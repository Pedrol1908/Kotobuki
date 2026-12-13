'use strict';
// DesktopMessagesView keeps the conversation list mounted while switching contacts.
const messages = (() => {
  const name = (u) => u?.remarkName?.trim() || u?.nickname || '网易云用户';
  const kindTitles = { song: '歌曲', playlist: '歌单', album: '专辑' };
  let thread = null,
    paneWidth = 330;
  function payload(msg) {
    let p = msg;
    if (typeof p === 'string') {
      try {
        p = JSON.parse(msg);
      } catch {
        p = { msg };
      }
    }
    const kind = Object.keys(kindTitles).find((k) => p?.[k]?.id);
    const text = String(p?.msg ?? p?.text ?? (typeof p === 'string' ? p : '')).trim();
    return { text, kind, t: p?.[kind] };
  }
  function summary(msg) {
    const { text, kind, t } = payload(msg);
    return text || (kind ? `［${kindTitles[kind]}］${t.name}` : '私信');
  }
  function time(ms, date = false) {
    if (!(+ms > 0)) return '';
    const d = new Date(+ms);
    return date && d.toDateString() !== new Date().toDateString()
      ? d.toLocaleDateString('zh-CN', { month: 'short', day: 'numeric' })
      : d.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' });
  }
  function person(u) {
    return `${img(u.avatarUrl, 144, 'circle')}<span class="dmName"><b>${esc(name(u))}</b><small>${esc(u.signature)}</small></span>`;
  }
  function conversation(c) {
    const u =
      [c.fromUser, c.toUser].find((user) => user?.userId && user.userId !== profile.userId) ||
      c.fromUser ||
      c.toUser;
    if (!u?.userId) return '';
    return `<button class="dmRow" data-a="openConversation" data-v="${ref(u)}" data-user="${esc(u.userId)}">${img(u.avatarUrl, 160, 'circle')}<span class="dmName">
        <span><b>${esc(name(u))}</b><time>${time(c.lastMsgTime, true)}</time></span>
        <span><small>${esc(summary(c.lastMsg))}</small>${c.newMsgCount > 0 ? `<em>${esc(c.newMsgCount)}</em>` : ''}</span></span></button>`;
  }
  function bubble(v) {
    const { kind, t, text } = payload(v.msg);
    const card = kind
      ? `<button class="dmResource" data-a="card" data-v="${ref({ kind, t })}">${img(cover(t), 160)}<span class="dmName"><small>${kindTitles[kind]}</small><b>${esc(t.name)}</b></span></button>`
      : '';
    return `<div class="dmBubble ${v.fromUser?.userId === profile.userId ? 'outgoing' : ''}">${card}${text ? `<div>${esc(text)}</div>` : ''}<time>${time(v.time)}</time></div>`;
  }
  const live = (t) => thread === t && t.node.isConnected && t.uid === profile?.userId;
  async function history(t, older = false) {
    if (t.loading || !live(t)) return;
    t.loading = true;
    const box = $('.dmHistory', t.node),
      before = box.scrollHeight;
    try {
      const r = await api(
        'msg/private/history',
        { userId: t.contact.userId, limit: 100, time: older ? t.items[0]?.time : -1, total: 'true' },
        'w+',
      );
      if (!live(t)) return;
      const items = r.msgs || [],
        all = older ? [...items, ...t.items] : items.slice();
      const unique = new Map(all.map((m) => [m.id ?? [m.time, m.fromUser?.userId, m.msg].join(':'), m]));
      t.items = [...unique.values()].sort((a, b) => a.time - b.time);
      box.innerHTML =
        (r.more && items.length ? pill('older', '更早的消息') : '') + t.items.map(bubble).join('');
      if (older) box.scrollTop += box.scrollHeight - before;
      else box.scrollTop = box.scrollHeight;
      const row = $$('.dmRow').find((el) => el.dataset.user === String(t.contact.userId));
      if (row) $('em', row)?.remove();
      if (row && t.items.length) {
        const last = t.items.at(-1);
        $('small', row).textContent = summary(last.msg);
        $('time', row).textContent = time(last.time, true);
      }
    } catch (e) {
      if (live(t)) {
        if (!t.items.length) box.innerHTML = fail(e);
        else toast(e.message);
      }
    } finally {
      t.loading = false;
      draftChanged(t);
    }
  }
  function draftChanged(t) {
    if (!live(t)) return;
    const field = $('#dm', t.node);
    field.style.height = 'auto';
    field.style.height = Math.min(120, field.scrollHeight + 2) + 'px';
    $('[data-a=sendText]', t.node).disabled = t.sending || t.loading || !field.value.trim();
  }
  async function send() {
    const t = thread;
    if (!t || !live(t) || t.sending || t.loading) return;
    const field = $('#dm', t.node),
      text = field.value.trim();
    if (!text) return;
    t.sending = true;
    field.readOnly = true;
    draftChanged(t);
    try {
      await sendMessage(t.contact.userId, text);
      if (!live(t)) return;
      field.value = '';
      await history(t);
    } finally {
      t.sending = false;
      field.readOnly = false;
      draftChanged(t);
    }
  }
  async function select(u) {
    const node = $('.dmPane');
    if (!node || !profile || !u?.userId) return;
    const t = (thread = { node, uid: profile.userId, contact: u, items: [] });
    route.arg.contact = u;
    $('#mail').classList.add('hasThread');
    for (const el of $$('.dmRow')) el.classList.toggle('chosen', el.dataset.user === String(u.userId));
    node.innerHTML = `<div class="dmHeader">${btn('backToList', 'back', '对话列表')}${person(u)}</div>
    <div class="dmHistory">${loading}</div>
    <div class="dmInput"><textarea id="dm" rows="1" maxlength="1000" aria-label="私信内容" placeholder="发私信给 ${esc(name(u))}"></textarea>${btn('sendText', 'sendUp', '发送')}</div>`;
    const field = $('#dm', node);
    field.oninput = () => draftChanged(t);
    field.onkeydown = (e) => {
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && e.keyCode !== 229) {
        e.preventDefault();
        if (live(t)) send().catch(problem);
      }
    };
    draftChanged(t);
    await history(t);
  }
  async function view({ offset = 0 }) {
    if (!profile)
      return heading('私信') + empty('登录网易云音乐后可以读取和发送私信。', pill('account', '登录'));
    const uid = profile.userId;
    const d = await api('msg/private/users', { offset, limit: 50, total: 'true' }, 'w+');
    if (profile?.userId !== uid) return '';
    const items = d.msgs || [];
    return `<div class="mailTitle"><b>私信</b></div>
    <div id="mail"><div class="dmList"><div class="dmListTitle"><b>对话</b><span>${items.length}</span></div><div class="dmRows">
      ${items.map(conversation).join('') || empty('暂无私信')}${paging(offset, 50, d.more ?? items.length === 50)}</div></div>
    <div class="dmDivider" role="separator" aria-label="对话列表宽度" aria-orientation="vertical" tabindex="0"></div>
    <div class="dmPane"><div class="dmEmpty">${icon('chat')}<h3>选择一段对话</h3>你和网易云好友的私信会显示在这里。</div></div></div>`;
  }
  function mount() {
    const area = $('#mail');
    if (!area) return;
    const tools = $('#messageTools');
    tools.innerHTML = btn('reload', 'refresh', '刷新私信') + btn('composeMessage', 'composeMail', '发起私信');
    tools.hidden = false;
    const gutter = $('.dmDivider', area);
    const resize = (width) => {
      paneWidth = Math.max(270, Math.min(410, width));
      area.style.setProperty('--dm-width', paneWidth + 'px');
      gutter.setAttribute('aria-valuenow', String(Math.round(paneWidth)));
    };
    resize(paneWidth);
    gutter.onpointerdown = (e) => gutter.setPointerCapture(e.pointerId);
    gutter.onpointermove = (e) => {
      if (gutter.hasPointerCapture(e.pointerId)) resize(e.clientX - area.getBoundingClientRect().left);
    };
    gutter.onkeydown = (e) => {
      if (!['ArrowLeft', 'ArrowRight'].includes(e.key)) return;
      e.preventDefault();
      e.stopPropagation();
      resize(paneWidth + (e.key === 'ArrowLeft' ? -10 : 10));
    };
    if (route.arg.contact) select(route.arg.contact).catch(problem);
  }
  async function compose() {
    requireLogin();
    const id = modal(
      '发起私信',
      '<input id="dmFind" type="search" placeholder="搜索关注的人" aria-label="搜索关注的人"><div class="dmPeople">' +
        loading +
        '</div>',
    );
    dialog.classList.add('messageSheet');
    $('.modalHead', dialog).innerHTML = '<h2>发起私信</h2>' + pill('dismiss', '完成');
    const field = $('#dmFind');
    field.focus();
    let users;
    try {
      users = await contacts();
    } catch (e) {
      if (dialog.open && modalId === id) $('.dmPeople').innerHTML = fail(e);
      return;
    }
    if (!dialog.open || modalId !== id) return;
    const choices = users.map((u) => ({ key: ref(u), u }));
    const filter = () => {
      const q = field.value.trim().toLocaleLowerCase();
      $('.dmPeople').innerHTML =
        choices
          .filter(({ u }) => name(u).toLocaleLowerCase().includes(q))
          .map(({ u, key }) => `<button data-a="pickContact" data-v="${key}">${person(u)}</button>`)
          .join('') || empty('暂无匹配的联系人');
    };
    field.oninput = filter;
    filter();
  }
  views.messages = view;
  Object.assign(actions, {
    composeMessage: compose,
    openConversation: (k) => select(cardsData.get(k)),
    pickContact: (k) => {
      dialog.close();
      return select(cardsData.get(k));
    },
    backToList: () => {
      delete route.arg.contact;
      $('#mail').classList.remove('hasThread');
    },
    chat: (id) => go('messages', { contact: { userId: +id, nickname: '私信' } }),
    sendText: send,
    older: () => thread && history(thread, true),
  });
  return {
    mount,
    clear() {
      thread = null;
    },
    name,
  };
})();
