'use strict';
async function allPlaylists(uid) {
  let combined = [],
    seen = new Set();
  for (;;) {
    const d = await api('user/playlist', { uid, limit: 2000, offset: combined.length, includeVideo: true });
    for (const t of d.playlist || []) {
      if (seen.has(t.id)) throw Error('歌单顺序发生变化，请刷新后重试');
      seen.add(t.id);
      combined.push(t);
    }
    if (!Array.isArray(d.playlist) || (!d.playlist.length && d.more))
      throw Error('歌单数据不完整，请刷新后再试');
    if (!(d.more ?? d.playlist.length === 2000)) break;
  }
  return { playlist: combined };
}
let libraryGeneration = 0;
async function refreshLibrary() {
  if (!profile) return;
  const uid = profile.userId,
    generation = ++libraryGeneration;
  const fresh = () => generation === libraryGeneration && uid === profile?.userId;
  const { playlist } = await allPlaylists(uid);
  if (!fresh()) return;
  accountLists = playlist;
  // The liked playlist has a stable server order. Fall back if unavailable.
  let ids;
  if (playlist[0]) {
    const result = await api('v6/playlist/detail', { id: playlist[0].id, n: 0, s: 8 }, 'e').catch(() => null);
    if (!fresh()) return;
    const p = result?.playlist;
    if (p?.trackIds?.length || p?.trackCount === 0) ids = (p.trackIds || []).map((t) => t.id);
  }
  if (!ids) ids = (await api('song/like/get', { uid }, 'e')).ids;
  if (!fresh()) return;
  if (Array.isArray(ids)) liked = new Set(ids);
  markPlaying();
}
let accountRevision = 0;
function activateAccount(user) {
  if (!(user?.userId > 0)) throw Error('网易云暂未返回有效账号');
  if (profile?.userId !== user.userId) {
    leaveRoom();
    accountLists = [];
    liked.clear();
    libraryGeneration++;
  }
  profile = user;
  nav();
  togetherRoom.restore().catch(() => {});
  // Account verification is complete. Library sync cannot turn it into a failed login.
  return refreshLibrary().catch(() => {
    if (profile === user) toast('已登录，音乐库同步失败。可在「收藏歌单」中重试。', 5500);
  });
}
async function loadAccount() {
  const revision = ++accountRevision;
  let user;
  try {
    user = await rpc('restoreAccount');
  } catch (e) {
    if (revision === accountRevision) toast('恢复登录失败，' + e.message, 5500);
    return;
  }
  if (revision !== accountRevision) return;
  await activateAccount(user);
  if (profile === user && ['home', 'liked'].includes(route.name)) render(route);
}
let activeLogin;
function cancelLogin() {
  const login = activeLogin;
  activeLogin = null;
  if (login?.attempt != null) rpc('cancelLogin', { attempt: login.attempt }).catch(() => {});
}
function currentLogin(login) {
  return activeLogin === login && dialog.open && modalId === login.modal;
}
async function runLogin(login) {
  if (!login || login.busy || !currentLogin(login)) return;
  login.busy = true;
  const status = $('#qrText'),
    qr = $('#qr'),
    retry = $('[data-a=retryLogin]', dialog);
  retry.hidden = true;
  let failures = 0;
  try {
    while (currentLogin(login)) {
      let reply;
      try {
        if (login.attempt == null) {
          login.attempt = await rpc('beginLogin', { web: login.browser });
          if (!currentLogin(login)) {
            await rpc('cancelLogin', { attempt: login.attempt }).catch(() => {});
            return;
          }
          if (login.browser) web('login:' + login.attempt);
        }
        if (login.confirmed) status.textContent = '已确认，正在验证账号…';
        reply = await rpc('loginStep', { attempt: login.attempt });
      } catch (e) {
        if (!currentLogin(login)) return;
        if (++failures >= 3) throw e;
        status.textContent = (login.confirmed ? '已确认，正在重新验证账号' : '正在重新连接网易云') + '…';
        await login.delay(failures * 1000);
        continue;
      }
      if (!currentLogin(login)) return;
      failures = 0;
      if (reply.state === 'reauthorize') {
        // The backend has discarded the key. A retry must start a fresh attempt.
        login.ended = true;
        qr.replaceChildren();
        const official = $('[data-a=webLogin]', dialog);
        official.textContent = '打开网易云官方扫码';
        official.classList.add('primary');
        qr.append(official);
        status.textContent = '网易云未完成授权（8821），旧码已停用。请在官方窗口用手机扫码，或刷新二维码。';
        official.focus();
        return;
      }
      if (reply.state === 'verified') {
        login.saving = true;
        status.textContent = '账号已验证，正在保存…';
        dialog.classList.add('savingLogin');
        $('#modal').inert = true;
        let user;
        try {
          user = await rpc('commitLogin', { attempt: login.attempt });
        } finally {
          dialog.classList.remove('savingLogin');
          $('#modal').inert = false;
        }
        if (!currentLogin(login)) return;
        activeLogin = null;
        dialog.close();
        toast('已登录 ' + user.nickname);
        const synced = activateAccount(user);
        refreshSettings();
        const page = route;
        await synced;
        if (profile === user && route === page) render(route);
        return;
      }
      if (reply.state === 'expired' || reply.state === 'closed') {
        login.ended = true;
        qr.replaceChildren();
        status.textContent =
          reply.state === 'expired' ? '二维码已过期，请刷新' : '官方登录窗口已关闭，可重新打开';
        return;
      }
      if (reply.state === 'confirmed') {
        login.confirmed = true;
        qr.innerHTML = '<i class="spinner"></i>';
        continue;
      }
      if (reply.img) qr.innerHTML = imgQR(reply.img);
      if (reply.state === 'web') {
        status.textContent = '请在官方窗口扫码。如未显示二维码，请点击右上角「登录」。完成后将自动验证。';
      } else if (reply.state === 'scanned') {
        login.scanned = true;
        status.textContent = '已扫码，请在手机上确认';
      } else if (reply.state === 'waiting') {
        status.textContent = login.scanned
          ? '已扫码，正在等待网易云返回授权结果…'
          : '使用网易云音乐 App 扫码确认';
      } else throw Error('无法识别网易云登录状态');
      await login.delay(1000);
    }
  } catch (e) {
    if (!currentLogin(login)) return;
    if (!qr.querySelector('img')) qr.replaceChildren();
    status.textContent = (login.confirmed && !login.saving ? '已确认，账号验证失败。' : '') + e.message;
    retry.textContent = login.saving ? '重新保存' : login.confirmed ? '重新验证' : '重试';
    retry.hidden = false;
  } finally {
    login.busy = false;
    login.saving = false;
  }
}
function signInSheet(browser = false, delay = wait) {
  accountRevision++;
  const m = modal(
    '登录网易云音乐',
    `<div class="welcome"><div id="qr"><i class="spinner"></i></div>
       <p id="qrText" role="status" aria-live="polite">${browser ? '正在打开官方登录窗口…' : '正在生成二维码…'}</p>
       <div class="row">${pill('retryLogin', '重试', '', '', 'primary')}${pill('account', browser ? '返回扫码登录' : '刷新二维码')}${pill('webLogin', browser ? '重新打开' : '官方网页登录')}</div>
       <small>登录会话使用 Windows 当前用户密钥加密保存在本机。</small></div>`,
  );
  dialog.classList.add('loginSheet');
  activeLogin = { modal: m, browser, delay };
  return runLogin(activeLogin);
}
async function account() {
  if (profile) {
    const link = (title, target) =>
      `<button data-a="accountLink" data-v="${target}">${title}${icon('nextPage')}</button>`;
    modal(
      '账户',
      `<div class="accountItems">${link('私信', 'messages')}${link('音乐云盘', 'cloud')}${link('下载', 'downloads')}</div>
      <div class="accountItems">${link('账户设置', 'settings')}</div>
      <div class="accountItems"><button class="signOut" data-a="logout">退出登录<span>${esc(profile.nickname)}</span></button></div>
      <div class="accountDone">${pill('dismiss', '完成', '', '', 'primary')}</div>`,
    );
    dialog.classList.add('accountSheet');
    return;
  }
  return signInSheet();
}
const imgQR = (s) => `<img class="qr" alt="网易云登录二维码" src="${esc(s)}">`;
views.profile = async ({ id }) => {
  let d = await api('v1/user/detail/' + id, {}, 'w').catch(() =>
      api('w/v1/user/detail/' + id, { all: 'true', userId: +id }, 'e'),
    ),
    u = d.profile || profile;
  const lists =
    (await api('user/playlist', { uid: id, limit: 200, offset: 0, includeVideo: true })).playlist || [];
  return (
    heading('个人主页', id === profile?.userId ? pill('logout', '退出登录') : pill('chat', '发私信', id)) +
    `<div class="detail">${img(u.avatarUrl, 320, 'circle')}<div><h2>${esc(u.nickname)}</h2><p>${esc(u.signature)}</p><b>等级 ${d.level ?? '—'}　听歌 ${d.listenSongs ?? '—'} 首　关注 ${u.follows}　粉丝 ${u.followeds}</b></div></div>` +
    section('歌单', cards(lists, 'playlist'))
  );
};
async function like(id) {
  requireLogin();
  id = +id;
  const uid = profile.userId;
  let yes = !liked.has(id);
  await api('radio/like', { trackId: id, alg: 'itembased', like: yes, time: '3' }, 'e');
  if (uid !== profile?.userId) return;
  libraryGeneration++;
  if (yes) liked.add(id);
  else liked.delete(id);
  markPlaying();
  toast(yes ? '已加入收藏歌曲' : '已取消喜欢');
  if (route.name === 'liked') render(route);
}
async function subscribe() {
  requireLogin();
  const entry = detailData,
    { kind, id, sub } = entry;
  const type = { playlist: 'playlist', album: 'album', podcast: 'djradio', artist: 'artist' }[kind];
  const params = kind === 'artist' ? { artistId: id, artistIds: JSON.stringify([id]) } : { id };
  const op = kind === 'playlist' ? 'subscribe' : 'sub';
  await api(
    `${type}/${sub ? 'un' : ''}${op}`,
    params,
    kind === 'playlist' ? 'e' : kind === 'album' ? 'w' : 'w-empty',
  );
  entry.sub = !sub;
  toast(sub ? '已取消' : '操作成功');
  const button = $('[data-a=subscribe]');
  if (entry === detailData && button) {
    const title = (entry.sub ? '取消' : '') + ({ artist: '关注', podcast: '订阅' }[kind] || '收藏');
    button.title = title;
    button.setAttribute('aria-label', title);
    button.classList.toggle('on', entry.sub);
    if (!$('svg', button)) button.textContent = title;
  }
  await refreshLibrary().catch(problem);
}
async function modifyList(id, pid, op) {
  requireLogin();
  const p = { pid: +pid, op, trackIds: JSON.stringify([String(id)]), imme: 'true' };
  const path = 'v1/playlist/manipulate/tracks';
  const d = await api(path, p, 'e', true);
  if (+d.code === 512) await api(path, { ...p, trackIds: JSON.stringify([String(id), String(id)]) }, 'e');
  else if (+d.code !== 200) throw Error(d.message || d.msg || '操作失败');
  dialog.close();
  toast(op === 'add' ? '已添加到歌单' : '已移除');
  if (route.name === 'detail' && route.arg.id === +pid) return render(route);
}
async function upload(t) {
  requireLogin();
  if (!confirm(`确认上传《${t.name}》到网易云音乐云盘？`)) return;
  dialog.close();
  toast('正在上传，请稍候…');
  await rpc('upload', { id: String(t.id) });
  toast('上传成功');
  if (route.name === 'cloud') render(route);
}
function textInput(id, placeholder, area = false) {
  return area
    ? `<textarea id="${id}" class="text" placeholder="${esc(placeholder)}" maxlength="1000"></textarea>`
    : `<input class="text" id="${id}" placeholder="${esc(placeholder)}" maxlength="300">`;
}
Object.assign(actions, {
  account,
  accountLink: (routeName) => {
    dialog.close();
    return go(routeName);
  },
  webLogin: () => signInSheet(true),
  retryLogin: () => (activeLogin?.ended ? signInSheet(activeLogin.browser) : runLogin(activeLogin)),
  like,
  subscribe,
  logout: async () => {
    if (!confirm('确定退出登录并清除本机保存的会话？')) return;
    accountRevision++;
    libraryGeneration++;
    await rpc('logout');
    if (dialog.open) dialog.close();
    profile = null;
    liked.clear();
    accountLists = [];
    historyPages = [];
    leaveRoom();
    go('home', {}, true);
  },
  chooseList: (id) => modifyList(menuTrack.id, +id, 'add'),
  createList: () =>
    modal(
      '新建歌单',
      textInput('newName', '歌单名称') +
        `<div class="setting"><label><input id="private" type="checkbox"> 设为私密歌单</label>${pill('makeList', '创建', '', '', 'primary')}</div>`,
    ),
  makeList: async () => {
    requireLogin();
    const name = $('#newName').value.trim();
    if (!name) throw Error('请填写歌单名称');
    const result = await api(
      'playlist/create',
      { name, privacy: $('#private').checked ? '10' : '0', type: 'NORMAL' },
      'w',
    );
    if (!(result.playlist?.id > 0)) throw Error('未收到有效的新歌单，请刷新后核对');
    dialog.close();
    toast('歌单已创建');
    return go('playlists');
  },
  deleteList: async (id) => {
    requireLogin();
    if (
      !accountLists.length ||
      +id === accountLists[0].id ||
      detailData?.item?.id !== +id ||
      detailData.item.creator?.userId !== profile.userId ||
      detailData.item.specialType === 5
    )
      throw Error('只能删除本人创建的普通歌单');
    if (!confirm(`确认删除歌单「${detailData.item.name}」？该操作会同步到云端。`)) return;
    await api('playlist/remove', { ids: JSON.stringify([+id]) }, 'w');
    return go('playlists', {}, true);
  },
  orderSong: () => withOrderSave(saveTrackOrder),
  uploadPick: () =>
    modal(
      '选择本地音乐',
      tracks.some((t) => t.local)
        ? tracks
            .filter((t) => t.local)
            .map((t) => pill('uploadTrack', t.name, ref(t), 'cloud'))
            .join('')
        : empty('请先在本地音乐中导入文件', pill('pickLocal', '前往导入')),
    ),
  pickLocal: () => {
    dialog.close();
    go('local');
  },
  uploadTrack: (v) => upload(cardsData.get(v)),
});
function commentHTML(c, id, reply = true) {
  const u = c.user || {};
  return `<div class="comment">${img(u.avatarUrl, 80, 'circle')}<div><button data-a="profile" data-v="${esc(u.userId)}">${esc(u.nickname || '云村用户')}</button><small>${new Date(c.time).toLocaleDateString()}　♡ ${esc(c.likedCount || 0)}</small><p>${esc(c.content)}</p>${reply ? pill('replies', `${c.replyCount || '查看'} 回复`, ref({ id, parentCommentId: c.commentId })) : ''}</div></div>`;
}
async function comments(id, offset = 0) {
  let m = modal('歌曲评论', loading, true);
  let d = await api(
    'v1/resource/comments/R_SO_4_' + id,
    { rid: +id, limit: 30, offset, beforeTime: 0 },
    'w+',
  );
  if (m !== modalId) return;
  modal(
    `歌曲评论 · ${d.total || 0}`,
    (!offset && d.hotComments?.length
      ? section('精彩评论', d.hotComments.map((c) => commentHTML(c, id)).join(''))
      : '') +
      section('最新评论', d.comments?.map((c) => commentHTML(c, id)).join('') || empty()) +
      `<div class="row">${offset ? pill('commentPage', '上一页', ref([id, offset - 30])) : ''}${d.more ? pill('commentPage', '下一页', ref([id, offset + 30])) : ''}</div>`,
    true,
  );
}
async function replies(key) {
  let { id, parentCommentId, time = -1 } = cardsData.get(key);
  let d = (
    await api(
      'resource/comment/floor/get',
      { parentCommentId, threadId: `R_SO_4_${id}`, time, limit: 30 },
      'w+',
    )
  ).data;
  modal(
    '评论回复',
    pill('comment', '返回评论', id) +
      ((d?.comments || []).map((c) => commentHTML(c, id, false)).join('') || empty('暂无回复')) +
      (d?.hasMore
        ? pill('replies', '下一页', ref({ id, parentCommentId, time: d.time || d.comments.at(-1)?.time }))
        : ''),
    true,
  );
}
async function wiki(id) {
  const d = await api('song/play/about/block/page', { songId: +id });
  const info = new Set();
  function collect(o) {
    if (!o || typeof o !== 'object') return;
    for (let [key, v] of Object.entries(o)) {
      if (typeof v === 'object') collect(v);
      else if (
        /^(title|name|text|content|desc|description|subTitle|value)$/i.test(key) &&
        typeof v === 'string' &&
        v.trim() &&
        !/^https?:/.test(v)
      )
        info.add(v);
    }
  }
  collect(d.data || d.blocks);
  modal('歌曲百科', [...info].map((x) => `<p>${esc(x)}</p>`).join('') || empty('这首歌暂无百科资料'), true);
}
async function copyText(text) {
  await navigator.clipboard.writeText(text);
  toast('已复制到剪贴板');
}
let shareItem;
function share(kind, t) {
  const url = `https://music.163.com/${kind}?id=${t.id}`;
  shareItem = { type: kind, id: t.id, name: t.name, url };
  modal(
    '分享',
    `<h3>${esc(t.name)}</h3><p>${esc(url)}</p><div class="row">${pill('copyLink', '复制链接')}${pill('systemShare', '系统分享')}${pill('sharePrivate', '私信分享')}${kind === 'album' ? '' : pill('timeline', '转发到动态')}</div>`,
  );
}
async function contacts() {
  requireLogin();
  const all = [],
    uid = profile.userId;
  for (let offset = 0; offset < 1000; ) {
    let d = await api(
      'user/getfollows/' + uid,
      { limit: Math.min(100, 1000 - offset), offset, order: true },
      'w+',
    );
    if (uid !== profile?.userId) throw Error('账号已切换，请重新选择联系人');
    if (!d.follow?.length) break;
    all.push(...d.follow);
    offset += d.follow.length;
    if (!d.more) break;
  }
  return [...new Map(all.map((x) => [x.userId, x])).values()];
}
async function sendMessage(id, text, resource) {
  requireLogin();
  const ids = [...new Set([id].flat().map(Number))].sort((a, b) => a - b);
  if (!ids.length || ids.some((v) => !Number.isSafeInteger(v) || v <= 0)) throw Error('请选择收件人');
  const data = { userIds: JSON.stringify(ids), msg: text, type: resource?.type || 'text' };
  if (resource) data.id = resource.id;
  if (!text && !resource) throw Error('请输入消息内容');
  await api('msg/private/send', data, 'e');
  toast('已发送');
}
Object.assign(actions, {
  comment: (id) => comments(id),
  commentPage: (v) => comments(...cardsData.get(v)),
  replies,
  wiki,
  profile: (id) => {
    dialog.close();
    go('profile', { id: +id });
  },
  copyLink: () => copyText(shareItem.url),
  systemShare: () =>
    navigator.share
      ? navigator.share({ title: shareItem.name, url: shareItem.url })
      : copyText(shareItem.url),
  sharePrivate: async () => {
    const expected = shareItem,
      id = modalId;
    const users = await contacts();
    if (id !== modalId || !dialog.open || expected !== shareItem) return;
    return modal(
      '私信分享',
      `<label>选择收件人</label><select id="target" multiple size="6">${users.map((u) => `<option value="${esc(u.userId)}">${esc(messages.name(u))}</option>`).join('')}</select>` +
        textInput('message', '附言（选填）', true) +
        pill('sendResource', '发送', '', '', 'primary'),
    );
  },
  sendResource: async () => {
    let id = Array.from($('#target').selectedOptions, (x) => x.value);
    if (!id.length) throw Error('请选择收件人');
    await sendMessage(id, $('#message').value.trim(), shareItem);
    dialog.close();
  },
  timeline: () => {
    requireLogin();
    modal(
      '转发到动态',
      textInput('moment', '说点什么…', true) + pill('postMoment', '发布到动态', '', '', 'primary'),
    );
  },
  postMoment: async () => {
    requireLogin();
    if (!['song', 'playlist'].includes(shareItem?.type)) throw Error('该内容暂时无法转发到动态');
    await api(
      'share/friends/resource',
      { type: shareItem.type, id: shareItem.id, msg: $('#moment').value.trim() },
      'e',
    );
    dialog.close();
    toast('已发布');
  },
});

globalThis.require = () => ({ info: () => {}, warn: console.warn, error: console.error });
async function fingerprint(samples) {
  await loadScript('wasm.js');
  await loadScript('fingerprint.js');
  return Promise.race([
    globalThis.GenerateFP(samples),
    wait(14000).then(() => {
      throw Error('音频指纹生成超时');
    }),
  ]);
}
const recognitionOptions = { 0: '持续识别', 3: '3 秒', 6: '6 秒', 9: '9 秒' };
function onboarding(value = '0') {
  if (value === 'start' || value === 'login') {
    prefs.intro = true;
    persist();
    if (value === 'login') return account();
    dialog.close();
    return;
  }
  const step = +value;
  const title = ['欢迎', '设置 MeloX', '网易云音乐账户'][step];
  const logo = (image, name) => `<div>${icon(image)}<b>${name}</b></div>`;
  let content;
  if (step === 0)
    content = `<img src="logo.png" alt=""><div><h1>MeloX</h1><p>为 Windows 独立构建的网易云音乐播放器</p></div>
  <div class="introFeatures">${logo('list', '完整资料库')}${logo('lyrics', '动态歌词')}${logo('cloud', '下载与云盘')}</div>
  <small>MeloX 是非官方第三方客户端，与网易云音乐及其关联公司不存在隶属、合作或授权关系。</small>`;
  else if (step === 1)
    content = `<div class="introForm">
    <h3>外观</h3>
    <div class="tabs">${Object.entries({ system: '跟随系统', light: '浅色', dark: '深色' })
      .map(([key, name]) => pill('introTheme', name, key, '', prefs.theme === key ? 'chosen' : ''))
      .join('')}</div>
    <h3>播放</h3><div class="settings">${selectSetting('quality', '播放音质', levels)}${toggleSetting('shrink', '暂停时缩小封面')}${toggleSetting('beat', '重拍暗角')}</div>
    <h3>听歌识曲</h3><div class="settings">${selectSetting('recognitionSeconds', '默认时长', recognitionOptions)}</div>
    <small>听歌识曲只会发送在这台电脑上生成的音频指纹。</small>
  </div>`;
  else
    content = `<div class="introUser">${profile ? img(profile.avatarUrl, 224) : icon('user')}
    <h2>${esc(profile?.nickname || '连接网易云音乐')}</h2>
    <p>${profile ? '已登录' : '登录后即可同步喜欢的音乐、歌单、播客、云盘、播放历史、私信和一起听。登录不是使用 MeloX 的必要条件。'}</p>
    </div><div class="benefits">${logo('radio', '直接连接网易云音乐原始接口')}${logo('folder', '登录 Cookie 仅保存在本机')}${logo('mini', '手机端与桌面端界面和设置相互独立')}</div>`;
  const button = (v, label, active = false) => pill('onboarding', label, v, '', active ? 'primary' : '');
  modal(
    title,
    `<div class="introBody">${content}</div><div class="introActions">
  ${step ? button(step - 1, '返回') : ''}<span></span>
  ${step < 2 ? button(step + 1, '继续', true) : profile ? button('start', '开始使用 MeloX', true) : button('start', '稍后登录') + button('login', '登录网易云音乐', true)}</div>`,
  );
  dialog.classList.add('onboarding');
  $('.modalHead', dialog).insertAdjacentHTML(
    'beforeend',
    [0, 1, 2].map((i) => `<i class="${i === step ? 'selected' : ''}"></i>`).join(''),
  );
  motion.animate($('.introBody', dialog), 'step', [{ opacity: 0 }, { opacity: 1 }], 220);
}
actions.onboarding = onboarding;
actions.introTheme = (key, b) => {
  prefs.theme = key;
  applyTheme();
  for (const item of $$('button', b.parentElement)) item.classList.toggle('chosen', b === item);
  persist();
};
function mergeMatches(old, entries) {
  const seen = new Set(),
    fresh = [];
  for (const item of entries) {
    const id = item.song?.id;
    if (!(id > 0) || seen.has(id)) continue;
    seen.add(id);
    fresh.push({ song: item.song, startTime: Math.max(0, Number(item.startTime) || 0) });
  }
  const result = old.slice();
  for (const item of fresh.reverse()) {
    const i = result.findIndex((x) => x.song.id === item.song.id);
    if (i < 0) result.unshift(item);
    else result[i] = item;
  }
  return result.slice(0, 100);
}
function recognitionResults(results) {
  if (!results.length) return empty('未识别到歌曲，换一段试试。', pill('recognize', '重新识别'));
  return (
    '<div class="cards">' +
    results
      .map(
        (item) =>
          '<div>' +
          card(item.song, 'song') +
          '<small>匹配位置 ' +
          fmt(item.startTime / 1000) +
          '</small></div>',
      )
      .join('') +
    '</div>'
  );
}
async function captureSamples(context, source, seconds) {
  await context.audioWorklet.addModule('recognition-worklet.js');
  const node = new AudioWorkletNode(context, 'song-recognition', {
    processorOptions: { seconds },
    channelCount: 1,
    channelCountMode: 'explicit',
    outputChannelCount: [1],
  });
  source.connect(node).connect(context.destination);
  return node;
}
async function recognize(method) {
  const seconds = recognitionTime(),
    continuous = seconds === 0;
  prefs.recognitionSource = method;
  persist();
  const session = modal(
    '正在听歌识曲',
    '<div class="welcome"><div class="pulse">' +
      icon('wave') +
      '</div>' +
      '<p id="recordTime">正在等待授权…</p>' +
      pill(continuous ? 'stopListening' : 'dismiss', continuous ? '结束识别' : '取消') +
      '</div><div id="liveMatches"></div>',
    continuous,
  );
  const valid = () => modalId === session && dialog.open;
  let stream,
    context,
    node,
    timeout,
    finished = false,
    busy = false,
    pending,
    results = [];
  const halt = () => {
    clearTimeout(timeout);
    stream?.getTracks().forEach((t) => t.stop());
    node?.disconnect();
    if (context && context.state !== 'closed') context.close().catch(() => {});
  };
  const end = () => {
    finished = true;
    halt();
    observer.disconnect();
    dialog.removeEventListener('close', end);
    if (actions.stopListening === stop) delete actions.stopListening;
  };
  const stop = () => {
    end();
    if (valid()) modal('识别结果', recognitionResults(results), true);
  };
  const fail = (e) => {
    if (finished) return;
    end();
    if (valid())
      modal(
        '未完成识别',
        '<p>' +
          esc(e.message) +
          '</p>' +
          pill('recognize', '重试') +
          (results.length ? recognitionResults(results) : ''),
      );
  };
  const observer = new MutationObserver(() => {
    if (!valid()) end();
  });
  observer.observe($('#modal'), { childList: true });
  dialog.addEventListener('close', end, { once: true });
  actions.stopListening = stop;
  const active = () => !finished && valid();
  const watchdog = () => {
    clearTimeout(timeout);
    timeout = setTimeout(() => fail(Error('未收到音频数据，请检查输入设备和授权')), 7000);
  };
  async function query() {
    if (busy || !pending || !active()) return;
    busy = true;
    const snapshot = pending;
    pending = null;
    try {
      const fp = await fingerprint(snapshot.samples);
      if (!active()) return;
      const d = await rpc('match', { fp, duration: String(snapshot.samples.length / 8000) });
      if (!active()) return;
      const matches = mergeMatches([], d.data?.result || []);
      if (matches.length) {
        results = mergeMatches(results, matches);
        if (!continuous) halt();
        $('#liveMatches').innerHTML = recognitionResults(results);
        const songs = await details(matches.map((x) => x.song.id)).catch(() => []);
        if (!active()) return;
        const byId = new Map(songs.map((t) => [t.id, t]));
        results = results.map((x) => ({ ...x, song: byId.get(x.song.id) || x.song }));
        if (!continuous) return stop();
        $('#liveMatches').innerHTML = recognitionResults(results);
      }
      if (snapshot.elapsed === seconds) return stop();
    } catch (e) {
      fail(e);
    } finally {
      busy = false;
      if (pending && active()) query();
    }
  }
  try {
    stream =
      method === 'system'
        ? await navigator.mediaDevices.getDisplayMedia({ video: true, audio: true })
        : await navigator.mediaDevices.getUserMedia({
            audio: {
              channelCount: 1,
              echoCancellation: false,
              noiseSuppression: false,
              autoGainControl: false,
            },
          });
    if (!active()) {
      halt();
      return;
    }
    if (!stream.getAudioTracks().length) throw Error('请在选择共享内容时勾选共享音频');
    for (const track of stream.getTracks())
      track.onended = () => {
        if (active()) stop();
      };
    context = new AudioContext({ sampleRate: 8000 });
    node = await captureSamples(
      context,
      context.createMediaStreamSource(new MediaStream(stream.getAudioTracks())),
      seconds,
    );
    if (!active()) {
      halt();
      return;
    }
    node.onprocessorerror = () => fail(Error('录音处理失败'));
    node.port.onmessage = ({ data }) => {
      if (!active()) return;
      const { elapsed, samples } = data;
      $('#recordTime').textContent = continuous
        ? '持续识别中 · ' + fmt(elapsed)
        : '聆听中 · ' + (seconds - elapsed) + ' 秒';
      if (!samples) return;
      if (elapsed === seconds) {
        halt();
        $('#recordTime').textContent = '正在匹配曲库…';
      } else watchdog();
      // A slow request keeps only the newest pending window.
      pending = data;
      query();
    };
    await context.resume();
    if (!active()) {
      halt();
      return;
    }
    $('#recordTime').textContent = continuous ? '持续识别中…' : '聆听中 · ' + seconds + ' 秒';
    watchdog();
  } catch (e) {
    fail(e);
  }
}
const recognitionTime = () =>
  [0, 3, 6, 9].includes(prefs.recognitionSeconds) ? prefs.recognitionSeconds : 6;
actions.recognize = () =>
  modal(
    '听歌识曲',
    '<div class="welcome">' +
      icon('wave') +
      '<p>每 3 秒在本机生成音频指纹并提交网易云匹配。持续识别只保留最近 9 秒音频，结束后释放。共享系统声音时请勾选共享音频。</p>' +
      selectSetting('recognitionSeconds', '识别时长', recognitionOptions) +
      '<div class="row">' +
      pill('listen', '麦克风', 'mic', 'mic', prefs.recognitionSource === 'mic' ? 'primary' : '') +
      (navigator.mediaDevices?.getDisplayMedia
        ? pill('listen', '系统声音', 'system', 'vol', prefs.recognitionSource === 'system' ? 'primary' : '')
        : '') +
      '</div></div>',
  );
actions.listen = recognize;
function selectSetting(k, title, values) {
  return `<label class="setting"><span>${esc(title)}</span><select data-pref="${k}">${Object.entries(values)
    .map(
      ([v, t]) => `<option value="${esc(v)}" ${String(prefs[k]) === v ? 'selected' : ''}>${esc(t)}</option>`,
    )
    .join('')}</select></label>`;
}
function toggleSetting(k, title) {
  return `<label class="setting"><span>${esc(title)}</span><input type="checkbox" data-pref="${k}" ${prefs[k] ? 'checked' : ''}></label>`;
}
function slider(k, title, min, max, step = 1) {
  return `<label class="setting"><span>${esc(title)}</span><input type="range" min="${min}" max="${max}" step="${step}" data-pref="${k}" value="${prefs[k]}"><output>${prefs[k]}</output></label>`;
}
function pvSettings() {
  const library = textPV.library;
  const selected = textPV.enabled() ? library[prefs.pv] : null;
  return (
    (library.length
      ? selectSetting('pvEngine', '文字 PV 渲染方式', { auto: '原版模板 · 仅限非商业用途', css: '基础动效' })
      : pill('installPV', '从 GitHub 下载原版模板组件')) +
    selectSetting('pv', '文字 PV 动效', selected ? library.map((t) => t.title) : pvStyles) +
    (selected ? '<small>' + esc(selected.detail) + '</small>' : '') +
    slider('pvSpeed', '动画速度', 0, 4, 0.1) +
    slider('pvPower', '动效强度', 0, 2, 0.1) +
    '<small>PV Tool © 2026 DanteAlighieri13210914。原版模板组件仅限非商业用途。部分模板含闪烁画面，可将速度设为 0 或开启系统减少动态效果。进入沉浸播放后单击隐藏控制，双击回到当前句。</small>'
  );
}
function refreshPVSettings() {
  for (const el of $$('.pvSettings')) el.innerHTML = pvSettings();
}
actions.installPV = async (_, button) => {
  button.disabled = true;
  button.textContent = '正在下载并校验…';
  try {
    await rpc('installPV');
    prefs.pvEngine = 'auto';
    if (await textPV.load(true)) {
      persist();
      toast('原版模板组件已就绪');
    }
  } finally {
    refreshPVSettings();
  }
};
function skySettings() {
  return (
    '<details class="skyOptions" ' +
    (prefs.style === 'skyline' ? 'open' : '') +
    '><summary>天际歌词</summary>' +
    toggleSetting('skyAwake', '显示天际歌词时屏幕常亮') +
    slider('skySize', '当前句字号', 36, 84) +
    slider('skyScale', '播放时最大缩放', 1, 1.2, 0.01) +
    slider('skyWidth', '当前句宽度', 0.4, 0.82, 0.02) +
    slider('skyNext', '下一句字号', 14, 44) +
    slider('skyPreview', '下一句不透明度', 0.2, 0.8, 0.01) +
    slider('skyGap', '预览间距', 4, 36) +
    slider('skyAmbient', '背景字号', 24, 72) +
    slider('skyChars', '每组字数上限', 1, 4) +
    slider('skyLimit', '背景组数上限', 4, 24) +
    slider('skyOpacity', '背景不透明度', 0.4, 1.8, 0.1) +
    slider('skyBlur', '背景模糊', 0, 2, 0.1) +
    slider('skyTilt', '背景最大倾角', 0, 20) +
    slider('skyDrift', '背景漂移', 0, 2, 0.1) +
    '</details>'
  );
}
function lyricAppearance() {
  return (
    selectSetting('style', '歌词样式', {
      apple: '流动歌词',
      eva: 'EVA',
      pv: '文字 PV',
      skyline: '天际歌词',
    }) +
    toggleSetting('melisma', '新版流动歌词（按 MelismaKit 参数）') +
    slider(
      prefs.melisma || prefs.motionPreset === 'custom' ? 'flowSize' : 'lyricSize',
      '流动歌词字号',
      prefs.melisma || prefs.motionPreset === 'custom' ? 20 : 18,
      prefs.melisma || prefs.motionPreset === 'custom' ? 64 : 52,
    ) +
    selectSetting('motionPreset', '动效预设', { appleMusic26: 'Apple Music 26', custom: '自定义' }) +
    toggleSetting('countdown', '前奏与间奏倒计时') +
    lyricLayoutOptions() +
    skySettings() +
    '<div class="pvSettings">' +
    pvSettings() +
    '</div>'
  );
}
function layoutSettings() {
  const list = [...prefs.home, ...Object.keys(homeLabels).filter((k) => !prefs.home.includes(k))];
  return (
    `<h3>主页内容</h3>` +
    list
      .map(
        (k) =>
          `<div class="setting"><label><input type="checkbox" data-home="${k}" ${prefs.home.includes(k) ? 'checked' : ''}> ${homeLabels[k]}</label>${prefs.home.includes(k) ? pill('raise', '上移', k) : ''}</div>`,
      )
      .join('') +
    `<h3>侧栏与音乐库</h3>` +
    Object.entries(navItems)
      .filter(([k]) => k !== 'home')
      .map(
        ([k, [i, t]]) =>
          `<label class="setting">${icon(i)}<span>${t}</span><input type="checkbox" data-nav="${k}" ${prefs.hidden.includes(k) ? '' : 'checked'}></label>`,
      )
      .join('')
  );
}
const preferences = $('#preferences');
let settingsToken = 0;
const settingsTabs = {
  general: '通用',
  layout: '功能',
  providers: '音乐源',
  play: '播放',
  files: '文件',
  advanced: '高级',
};
const settingsHeights = { general: 570, layout: 480, providers: 480, play: 620, files: 620, advanced: 600 };
async function openSettings(tab = 'general') {
  const token = ++settingsToken;
  const primary = ['lyrics', 'eq', 'beatnet'].includes(tab) ? 'play' : tab;
  const body = await settingsContent(tab);
  if (token !== settingsToken) return;
  if (tab === 'about') return modal('关于 Kotobuki', body, true);
  preferences.dataset.tab = tab;
  preferences.style.setProperty('--dialog-height', settingsHeights[primary] + 'px');
  if (preferences.contains($('#toast'))) document.body.append($('#toast'));
  preferences.innerHTML = `
    ${tabset(settingsTabs, primary, 'settingTab')}
    <div class="settingsScroll">
    ${primary === 'play' ? tabset({ play: '播放', lyrics: '歌词' }, tab === 'lyrics' ? 'lyrics' : 'play', 'settingTab') : ''}
    <div class="settings">${body}</div></div>
    <div class="settingsActions">
    ${pill('settingTab', '?', 'about')}${pill('restoreDefaults', '恢复默认设置…')}
    <span></span>${pill('closeSettings', '取消')}${pill('closeSettings', '好', '', '', 'primary')}</div>`;
  if (tab === 'beatnet') updateBeatNetPanel(token);
  if (!preferences.open) preferences.showModal();
  else
    motion.animate($('.settingsScroll', preferences), 'settings-page', [{ opacity: 0 }, { opacity: 1 }], 220);
  if (tab === 'play') {
    playbackHints();
    populateAudioPreferences($('.audioPreferences', preferences));
  }
}
function playbackHints() {
  const panel = $('.playbackDisplay', preferences);
  if (!panel) return;
  $('.beatSetting', panel).hidden = prefs.backdrop !== 'light';
  $('.qualitySetting', panel).hidden = prefs.backdrop === 'still';
  $('.qualityDetail', panel).textContent = {
    automatic: '根据 Windows 节电模式自动调整画面尺寸和刷新频率。',
    high: '按窗口物理分辨率渲染，增加显卡负载。',
    standard: '使用标准分辨率，平衡清晰度和功耗。',
    low: '降低画面尺寸和刷新频率以节省电量。',
  }[prefs.backgroundQuality];
  $('.rememberDetail', panel).textContent = prefs.rememberPage
    ? '再次打开播放器时恢复封面、歌词或队列页面。'
    : '每次打开播放器时从歌词页面开始。';
  $('.spatialDetail', preferences).textContent = {
    automatic: '按设备支持的扬声器布局输出，最多支持 8 声道。',
    multichannelOnly: '保留多声道布局，不扩展立体声音源的声道。',
    disabled: '播放器最多输出两个声道。',
  }[prefs.spatialMode];
}
// Device enumeration may wait for the document to become visible. Populate
// only the two device controls, without waiting to display the other settings.
function populateAudioPreferences(
  box,
  readVolume = () => rpc('volume'),
  enumerate = () => navigator.mediaDevices?.enumerateDevices(),
) {
  const fill = async (selector, read, render) => {
    try {
      const value = await read();
      if (box.isConnected) $(selector, box).innerHTML = render(value);
    } catch {
      // The other controls still work without access to this device.
    }
  };
  return Promise.all([
    fill('.systemVolume', readVolume, (sys) =>
      Number.isFinite(sys)
        ? `<label class="setting">系统音量<input id="sysvol" type="range" min="0" max="100" value="${Math.round(sys * 100)}"></label>`
        : '',
    ),
    fill('.outputDevices', enumerate, (items) => {
      const devices = (items || []).filter((x) => x.kind === 'audiooutput' && x.deviceId);
      return devices.length && AudioContext.prototype.setSinkId
        ? selectSetting('sink', '音频输出', {
            '': '系统默认',
            ...Object.fromEntries(devices.map((x) => [x.deviceId, x.label || x.deviceId.slice(0, 6)])),
          })
        : '';
    }),
  ]);
}
function refreshSettings() {
  if (preferences.open) return openSettings(preferences.dataset.tab);
}
actions.closeSettings = () => preferences.close();
actions.restoreDefaults = async () => {
  if (!confirm('恢复播放、歌词和外观偏好？音乐库、账户、历史和下载将保留。')) return;
  const { intro, source, hidden, home, sync, autoUpdate } = prefs;
  prefs = {
    ...structuredClone(defaults),
    intro,
    source,
    hidden,
    home,
    sync,
    autoUpdate,
    lyricCatalog: prefs.lyricCatalog,
    lyricSelected: prefs.lyricSelected,
  };
  autoMix.change();
  audio.playbackRate = prefs.speed;
  playbackVolume.apply();
  configureOutput();
  backdrop.change(imgUrl(cover(nowTrack()), 800));
  equalizerGraph?.update(prefs);
  applyTheme();
  renderBar();
  redrawLines();
  changeLyricSource();
  await refreshSettings();
};
preferences.addEventListener('close', () => {
  if (preferences.open) return;
  settingsToken++;
  if (preferences.contains($('#toast'))) document.body.append($('#toast'));
  preferences.replaceChildren();
  if (route.name === 'home' || route.name === 'search') render(route);
});
async function settingsContent(tab) {
  let body = '';
  if (tab === 'general')
    body =
      selectSetting('theme', '外观', { system: '跟随系统', light: '浅色', dark: '深色' }) +
      selectSetting('source', '搜索音源', sources) +
      selectSetting('quality', '播放音质', levels) +
      selectSetting('recognitionSeconds', '听歌识曲默认时长', recognitionOptions) +
      `<div class="setting">网易云音乐${pill('account', profile?.nickname || '登录')}${profile ? pill('logout', '退出登录') : ''}</div>` +
      `<div class="setting">使用引导${pill('onboarding', '重新显示使用引导', '0')}</div>`;
  if (tab === 'files')
    body =
      selectSetting('download', '下载音质', levels) +
      selectSetting('cache', '自动缓存已授权歌曲', {
        0: '关闭',
        1: '首次播放',
        2: '播放 2 次',
        3: '播放 3 次',
        5: '播放 5 次',
        10: '播放 10 次',
        20: '播放 20 次',
      }) +
      selectSetting('cacheQuality', '自动缓存音质', levels) +
      '<div class="setting"><span id="diskStats">' +
      downloads.stats() +
      '</span>' +
      pill('repairDownloads', '修复下载记录') +
      '</div>' +
      '<div class="setting"><span>自动缓存播放计数</span>' +
      pill('resetCacheCounts', '重置计数…') +
      '</div>' +
      '<div class="setting"><span>已下载的歌曲</span>' +
      pill('clearDownloads', '清空下载…') +
      '</div>' +
      `<div class="setting">音乐目录${pill('open', '打开下载文件夹', 'folder', 'folder')}</div>`;
  if (tab === 'advanced')
    body =
      toggleSetting('sync', '向网易云同步播放记录和听歌时长') +
      toggleSetting('autoUpdate', '启动时检查更新') +
      `<div class="setting">Kotobuki ${esc(version)}${pill('update', '检查更新')}${pill('settingTab', '关于', 'about')}</div>`;
  if (tab === 'play') {
    body =
      '<h3>音质与控制</h3>' +
      selectSetting('quality', '播放音质', levels) +
      selectSetting('volumeMode', '音量控制', {
        hidden: '不显示',
        independent: '独立音量',
        system: '系统音量',
      }) +
      toggleSetting('previousRestarts', '上一首优先回到歌曲开头') +
      '<h3>空间音频</h3>' +
      selectSetting('spatialMode', '模式', {
        automatic: '自动',
        multichannelOnly: '仅多声道',
        disabled: '关闭',
      }) +
      '<small class="spatialDetail"></small><small>空间音效由 Windows 和输出设备处理。' +
      pill('open', '系统声音设置', 'sound') +
      '</small>' +
      '<section class="playbackDisplay"><h3>正在播放</h3>' +
      selectSetting('backdrop', '背景样式', {
        mesh: 'Apple Music',
        light: '流动光影',
        still: '模糊封面',
      }) +
      slider('backgroundMotion', '背景动效强度', 0.4, 1.4, 0.1) +
      '<div class="beatSetting">' +
      toggleSetting('beat', '重拍暗角') +
      '</div>' +
      '<div class="qualitySetting">' +
      selectSetting('backgroundQuality', '背景画质', {
        automatic: '自动',
        high: '高',
        standard: '标准',
        low: '低',
      }) +
      '<small class="qualityDetail"></small></div>' +
      toggleSetting('shrink', '暂停时缩小封面') +
      toggleSetting('rememberPage', '记住播放器页面') +
      '<small class="rememberDetail"></small>' +
      selectSetting('awake', '屏幕常亮', { disabled: '关闭', player: '播放器常亮', lyrics: '歌词页常亮' }) +
      '</section>' +
      graphicEQ.panel() +
      '<h3>自动混音</h3>' +
      selectSetting('mix', '过渡方式', { off: '关闭', smart: '智能混音', fixed: '固定交叉淡化' }) +
      selectSetting('mixBars', '过渡长度', { 4: '4 小节', 8: '8 小节', 16: '16 小节' }) +
      selectSetting('mixTail', '上一首结束位置', {
        0: '播放到结尾',
        2: '提前 2 小节',
        4: '提前 4 小节',
        8: '提前 8 小节',
      }) +
      toggleSetting('mixTempo', '匹配歌曲速度') +
      toggleSetting('mixQuiet', '跳过安静开头') +
      toggleSetting('mixStream', '分析网络歌曲') +
      selectSetting('mixFallback', '分析不可用时', {
        crossfade: '固定交叉淡化',
        shortCrossfade: '短交叉淡化',
        normal: '普通切歌',
      }) +
      '<small>智能混音和重拍暗角会读取整首音频，在本机分析。流媒体可能额外消耗流量。</small>' +
      '<h3>播放与设备</h3>' +
      slider('speed', '播放速度', 0.5, 2, 0.05) +
      toggleSetting('similar', '队尾自动播放相似歌曲') +
      toggleSetting('blur', '背景随播放流动') +
      toggleSetting('pauseDevice', '音频设备变化时暂停') +
      '<div class="audioPreferences"><div class="systemVolume"></div><div class="outputDevices"></div></div>' +
      '<details><summary>更多过渡设置</summary>' +
      slider('fade', '固定淡化（秒）', 3, 20) +
      slider('mixPreload', '预载提前量（秒）', 30, 180, 5) +
      selectSetting('mixCurve', '淡化曲线', { equalPower: '等功率', smooth: '平滑', linear: '线性' }) +
      slider('mixMaxTempo', '最大节奏调整（%）', 1, 8) +
      slider('mixConfidence', '最低置信度', 0.2, 0.8, 0.01) +
      '</details>' +
      '<div class="setting"><span>BeatNet 节拍分析</span>' +
      pill('settingTab', '查看详情', 'beatnet') +
      '</div>';
  }
  if (tab === 'beatnet')
    body =
      '<h3>BeatNet 节拍分析</h3><div id="beatNetPanel"></div><div class="setting">' +
      pill('analyzeBeats', '重新分析') +
      pill('settingTab', '返回播放设置', 'play') +
      '</div>';
  if (tab === 'eq') body = graphicEQ.panel() + pill('settingTab', '返回播放设置', 'play');
  if (tab === 'lyrics') body = lyricSettings();
  if (tab === 'layout') body = layoutSettings();
  if (tab === 'providers')
    body =
      selectSetting('source', '当前搜索音源', sources) +
      '<p>导入信任的 .meisource 包。第三方音源在独立 Worker 中运行，支持包内音频与内置服务域名。需要原生 SDK 或其他服务的音源可能不可用。</p>' +
      [...installed]
        .map(
          ([key, m]) =>
            `<div class="setting"><span>${esc(m.name)} · ${esc(m.version)}</span>${pill('removeSource', '移除', key)}</div>`,
        )
        .join('') +
      '<div class="row actions">' +
      pill('installSource', '导入音乐源', '', 'plus', 'primary') +
      '</div>';
  if (tab === 'about')
    body = `<div class="welcome"><img src="logo.png"><h2>Kotobuki ${esc(version)}</h2><p>基于 MeloX 的 Windows 独立移植版 · GPLv3<br>非官方网易云音乐客户端</p><div class="row">${pill('open', '项目源码', 'source')}${pill('open', '上游 MeloX', 'upstream')}${pill('update', '检查更新')}${pill('open', '更新日志', 'releases')}${pill('notices', '开源许可')}</div></div><h3>键盘快捷键</h3><p>空格 播放或暂停　← / → 快进与后退　Ctrl + ← / → 切歌<br>↑ / ↓ 音量　L 歌词　Q 队列　M 迷你模式　F 沉浸模式　Ctrl + F 搜索</p><small>网易云音乐服务和曲目授权由服务方提供。音频指纹来自 @neteaseapireborn/api，音乐源、许可证与署名详见源码。</small>`;
  return body;
}
function settingsChange(e) {
  const el = e.target,
    { pref, nav: section, home } = el.dataset;
  if (el.closest('.equalizer')) return graphicEQ.change(el);
  if (el.id === 'sysvol') {
    playbackVolume.setSystem(el.value / 100);
    return;
  }
  if (home) {
    prefs.home = el.checked ? [...prefs.home, home] : prefs.home.filter((k) => k !== home);
    refreshSettings();
  } else if (section) {
    prefs.hidden = el.checked ? prefs.hidden.filter((k) => k !== section) : [...prefs.hidden, section];
    nav();
  } else if (pref) {
    if (['similar', 'mix', 'shuffle', 'loop'].includes(pref) && togetherRoom.locked()) {
      if (el.type === 'checkbox') el.checked = prefs[pref];
      else el.value = prefs[pref];
      return;
    }
    const previous = prefs[pref];
    prefs[pref] =
      el.type === 'checkbox' ? el.checked : typeof defaults[pref] === 'number' ? +el.value : el.value;
    const lyricBox = el.closest('.lyricOptions');
    if (lyricBox && el.type === 'checkbox') {
      for (const section of $$('[data-show-when]', lyricBox))
        section.hidden = !optionVisible(section.dataset.showWhen);
    }
    if (el.type === 'range') {
      const out = el.nextElementSibling;
      out.textContent = out.dataset.unit ? lyricValue(+el.value, out.dataset.unit) : el.value;
    }
    if (pref.startsWith('float')) {
      if (pref === 'floatBack')
        $('.artBlur', el.closest('.lyricExtension')).hidden = el.value !== 'blurredArtwork';
      broadcast();
      return persist();
    }
    if (['lyricSource', 'lyricAMLL', 'lyricQQ'].includes(pref)) {
      changeLyricSource();
      if (pref === 'lyricSource') renderLyricsPage(el.closest('.lyricOptions'), 'content');
      return;
    }
    if (pref === 'mix' && prefs.mix !== 'off') prefs.mixLast = prefs.mix;
    if (pref.startsWith('mix') || ['beat', 'fade', 'quality'].includes(pref)) autoMix.change();
    if (pref === 'style') {
      const skyOptions = $('.skyOptions', el.closest('dialog') || document);
      if (skyOptions) skyOptions.open = prefs.style === 'skyline';
    }
    if (pref === 'pvSpeed') prefs.pvCustomized = true;
    if (pref === 'pv' || pref === 'pvEngine') {
      prefs.pvCustomized = false;
      prefs.pvSpeed = textPV.enabled() ? textPV.library[prefs.pv].speed : 1;
      refreshPVSettings();
      const setting = $('[data-pref="' + pref + '"]', preferences.open ? preferences : dialog);
      setting?.focus({ preventScroll: true });
    }
    if (pref === 'speed') audio.playbackRate = prefs.speed;
    if (pref === 'volumeMode') playbackVolume.apply();
    if (pref === 'spatialMode') configureOutput();
    if (pref === 'quality' && prefs.quality !== previous) reloadQuality().catch(problem);
    if (pref === 'similar' || pref === 'mix') updateQueueModes();
    if (['backdrop', 'backgroundQuality', 'rememberPage', 'spatialMode'].includes(pref)) playbackHints();
    if (pref === 'rememberPage') prefs.lastPage = prefs.rememberPage && immersiveOpen ? sideMode : 'lyrics';
    if (pref === 'notifyLyrics' && el.checked) {
      const deny = () => {
        prefs.notifyLyrics = false;
        el.checked = false;
        persist();
        toast('当前环境未允许歌词通知');
      };
      if (!('Notification' in window)) deny();
      else
        Notification.requestPermission()
          .then((r) => {
            if (r !== 'granted') deny();
            else lyricNotices.update();
          })
          .catch(deny);
    }
    if (pref === 'sink' && ctx)
      ctx
        .setSinkId(el.value)
        .then(() => configureOutput())
        .catch(problem);
    applyTheme();
    if (pref === 'melisma' || pref === 'motionPreset')
      renderLyricsPage(el.closest('.lyricOptions'), 'appearance');
    if (pref === 'followLyrics' || pref === 'followDelay') manualUntil = 0;
    if (
      [
        'word',
        'lift',
        'roma',
        'translate',
        'pv',
        'pvEngine',
        'style',
        'duet',
        'melisma',
        'pseudoTiming',
        'motionPreset',
        'longMode',
        'longThreshold',
        'expansion',
        'gradientWidth',
        'gradientReduction',
        'glowPower',
        'glowOnlyLong',
        'romaRange',
        'translationRange',
      ].includes(pref)
    )
      redrawLines();
    else if (
      pref.startsWith('sky') ||
      [
        'offset',
        'lyricSize',
        'flowSize',
        'romaScale',
        'focusScale',
        'lyricWeight',
        'lineSpace',
        'focusY',
        'followLyrics',
        'followDelay',
        'focusLead',
        'translationScale',
        'countdown',
        'timedOffset',
        'pvSpeed',
        'pvPower',
      ].includes(pref)
    )
      syncLyrics(true);
    if (['backdrop', 'blur', 'backgroundQuality', 'backgroundMotion'].includes(pref))
      backdrop.change(imgUrl(cover(nowTrack()), 800));
    barState();
  } else return;
  persist();
}
document.addEventListener('input', settingsChange);
function newerWindowsVersion(tag, installed) {
  const candidate = /^windows-v(\d+)\.(\d+)\.(\d+)$/.exec(tag);
  if (!candidate) return false;
  const local = installed.split('.').map(Number);
  for (let i = 0; i < 3; i++) {
    const part = Number(candidate[i + 1]);
    if (part !== local[i]) return part > local[i];
  }
  return false;
}
async function checkUpdate(manual) {
  const d = await rpc('updates');
  if (newerWindowsVersion(d.tag, version))
    modal('发现新版本 ' + d.tag, `<p>${esc(d.notes)}</p>` + pill('open', '查看版本', 'releases'));
  else if (manual) toast(d.tag ? '已是最新版本' : '暂时没有可用的 Windows 版本');
}
Object.assign(actions, {
  settingTab: openSettings,
  update: () => checkUpdate(true),
  raise: (k) => {
    let i = prefs.home.indexOf(k);
    if (i > 0) {
      prefs.home.splice(i, 1);
      prefs.home.splice(i - 1, 0, k);
      persist();
      refreshSettings();
    }
  },
});
boot().catch((e) => {
  page.innerHTML = fail(e);
  problem(e);
});

function sameIDs(a, b) {
  return a.length === b.length && a.every((id, i) => id === b[i]);
}
function validOrder(ids) {
  return new Set(ids).size === ids.length && ids.every((id) => Number.isSafeInteger(id) && id > 0);
}
function needsOrderUpdate(original, desired, latest) {
  const set = new Set(original);
  if (
    !validOrder(original) ||
    !validOrder(desired) ||
    desired.length !== original.length ||
    desired.some((id) => !set.has(id))
  )
    throw Error('歌单数据不完整，请刷新后再试');
  if (sameIDs(desired, latest)) return false;
  if (!sameIDs(original, latest)) throw Error('云端歌单已变化，请刷新后再试');
  return true;
}
function ownedTrackIDs(item, uid, id) {
  const ids = (item?.trackIds?.length ? item.trackIds : item?.tracks || []).map((t) => t.id);
  if (
    !item ||
    item.id !== id ||
    item.creator?.userId !== uid ||
    profile?.userId !== uid ||
    !accountLists.length ||
    accountLists[0].id === id ||
    item.specialType === 5 ||
    ids.length < item.trackCount ||
    !validOrder(ids)
  )
    throw Error('无法核对歌单所有者或全部曲目，请刷新后再试');
  return ids;
}
let orderSaving = false;
async function withOrderSave(save) {
  requireLogin();
  if (orderSaving) throw Error('正在保存顺序，请稍候');
  orderSaving = true;
  try {
    return await save(profile.userId);
  } finally {
    orderSaving = false;
  }
}
async function saveTrackOrder(uid) {
  const { id, item } = detailData;
  const original = ownedTrackIDs(item, uid, id);
  const move = menuTrack?.id,
    from = original.indexOf(move);
  const pos = Number($('#toIndex').value) - 1;
  if (from < 0 || !Number.isInteger(pos) || pos < 0 || pos >= original.length) throw Error('请输入有效序号');
  const ids = original.slice();
  ids.splice(pos, 0, ...ids.splice(from, 1));
  const latest = await api('v6/playlist/detail', { id, n: 100, s: 8 }, 'e');
  if (needsOrderUpdate(original, ids, ownedTrackIDs(latest.playlist, uid, id))) {
    await api('playlist/manipulate/tracks', { pid: id, trackIds: JSON.stringify(ids), op: 'update' }, 'e');
  }
  if (profile?.userId === uid && id === detailData?.id) {
    if ($('#toIndex')) dialog.close();
    await render(route);
  }
}
function renderPlaylistOrder() {
  modal(
    '调整歌单顺序',
    orderedLists
      .map(
        (t, i) =>
          `<div class="setting"><span>${esc(t.name)}</span>${i > 1 ? pill('moveList', '上移', i) : ''}</div>`,
      )
      .join('') + pill('saveListOrder', '同步到云端', '', 'check', 'primary'),
  );
}
let orderedLists = [],
  orderOriginal = [],
  orderUser;
actions.sortLists = async () => {
  requireLogin();
  const uid = profile.userId,
    first = accountLists[0]?.id;
  const { playlist } = await allPlaylists(uid);
  if (!first || playlist[0]?.id !== first || profile?.userId !== uid)
    throw Error('云端歌单已变化，请刷新后再试');
  orderOriginal = playlist.map((t) => t.id);
  orderUser = uid;
  orderedLists = playlist;
  renderPlaylistOrder();
};
actions.moveList = (i) => {
  i = +i;
  if (i <= 1 || i >= orderedLists.length || orderSaving) return;
  const scroll = dialog.scrollTop;
  orderedLists.splice(i - 1, 0, ...orderedLists.splice(i, 1));
  renderPlaylistOrder();
  dialog.scrollTop = scroll;
};
actions.saveListOrder = () =>
  withOrderSave(async (uid) => {
    const original = orderOriginal,
      ids = orderedLists.map((t) => t.id);
    const verify = async () => {
      const latest = (await allPlaylists(uid)).playlist.map((t) => t.id);
      if (uid !== profile?.userId || uid !== orderUser || latest[0] !== original[0] || ids[0] !== original[0])
        throw Error('账号或收藏歌单已更改');
      return needsOrderUpdate(original, ids, latest);
    };
    if (await verify()) {
      const data = { ids: JSON.stringify(ids) };
      try {
        await api('playlist/order/update', data, 'w');
      } catch (e) {
        if (e.message !== '音乐服务返回空响应') throw e;
        // The server may already have applied the order before dropping its response.
        if (await verify()) await api('playlist/order/update', data, 'e');
      }
    }
    if (profile?.userId !== uid) return;
    dialog.close();
    await render(route);
    toast('已更新歌单顺序');
  });

actions.installSource = async () => {
  const entry = await rpc('installSource');
  if (entry) {
    registerSource(entry);
    prefs.source = entry.key;
    persist();
    refreshSettings();
    toast('音源已导入');
  }
};
actions.removeSource = async (key) => {
  if (!installed.has(key) || !confirm('确定从本机移除此音源？')) return;
  await rpc('removeSource', { id: key });
  installed.delete(key);
  delete sources[key];
  if (prefs.source === key) prefs.source = 'netease';
  persist();
  refreshSettings();
};

actions.notices = async () => {
  let text = await (await fetch('notices.txt')).text();
  modal(
    '开源许可',
    `<pre style="user-select:text;white-space:pre-wrap;overflow-wrap:anywhere">${esc(text)}</pre>`,
    true,
  );
};

actions.analyzeBeats = () => autoMix.analyze();
function updateBeatNetPanel(token) {
  const host = $('#beatNetPanel');
  if (!host || token !== settingsToken) return;
  const field = (label, value) =>
    '<div class="setting"><span>' + esc(label) + '</span><b>' + esc(String(value)) + '</b></div>';
  const t = autoMix.analysis,
    plan = autoMix.plan;
  let html = field('当前歌曲', nowTrack()?.name || '—') + field('分析状态', autoMix.status);
  if (t) {
    const time = audio.currentTime,
      i = Math.floor(time * 50);
    const recent = (a) => Math.max(0, ...a.subarray(Math.max(0, i - 7), i + 1)).toFixed(3);
    const beat = t.beats.findLastIndex((v) => v <= time),
      phase = t.beats.indexOf(t.downbeats[0]);
    const inBar = beat < 0 ? '—' : ((beat - Math.max(0, phase) + 4) % 4) + 1;
    html +=
      field('BPM · 置信度', t.bpm.toFixed(1) + ' · ' + (t.confidence * 100).toFixed(1) + '%') +
      field('节拍 · 重拍', t.beats.length + ' · ' + t.downbeats.length) +
      field('当前小节拍位 · 播放位置', inBar + ' · ' + fmt(time)) +
      field('节拍 · 重拍概率（近 160 毫秒）', recent(t.beat) + ' · ' + recent(t.down)) +
      field('起音 · 暗角强度', (t.onset[i] || 0).toFixed(3) + ' · ' + beatNet.pulse(t, time).toFixed(3)) +
      field('分析帧', Math.min(i + 1, t.energy.length) + ' / ' + t.energy.length) +
      field('分析片段 · 全零输出', t.segments + ' · ' + t.stats.zero) +
      field('非零特征 · 特征总数', t.stats.nonzero + ' · ' + t.stats.count) +
      field('特征最大值 · 均值', t.stats.max.toFixed(4) + ' · ' + t.stats.mean.toFixed(4));
  }
  if (plan)
    html +=
      field('过渡起点 · 时长', fmt(plan.start) + ' · ' + plan.seconds.toFixed(2) + ' 秒') +
      field('下一首切入位置', fmt(plan.at));
  host.innerHTML =
    html +
    field('模型', 'BeatNetBDA · CPU') +
    field('输入', '1 × 1600 × 272 · 22,050 Hz') +
    field('输出', '50 帧/秒 · 节拍和重拍');
  setTimeout(() => updateBeatNetPanel(token), 100);
}
