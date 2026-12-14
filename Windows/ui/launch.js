'use strict';
// See DesktopLaunchExperience and NeteaseMusicLinkParser. Never keep the
// clipboard text, navigate to its URL, or pass it to the search service.
function parseLaunchLink(text) {
  if (typeof text !== 'string' || text.length > 65536) return;
  for (const match of text.matchAll(/https?:\/\/[^\s<>"'，。！？、【】（）「」]+/gi)) {
    let url;
    try {
      url = new URL(match[0].replace(/&amp;/gi, '&').replace(/[.,;!?)\]}]+$/, ''));
    } catch {
      continue;
    }
    if (!/^(?:[a-z0-9-]+\.)*music\.163\.com$/.test(url.hostname) || url.username || url.password || url.port)
      continue;
    if (url.pathname.toLowerCase().includes('/listen-together/')) {
      try {
        const invite = togetherRoom.parse(url.href);
        if (!/^[\w-]{1,128}$/.test(invite.roomId) || !/^[1-9]\d{0,19}$/.test(invite.inviterId)) continue;
        return {
          kind: 'room',
          url: 'https://st.music.163.com/listen-together/share/?' + new URLSearchParams(invite),
        };
      } catch {
        continue;
      }
    }
    const paths = [url];
    if (/^#\/?(m\/)?song\?/i.test(url.hash))
      paths.push(new URL('/' + url.hash.slice(1).replace(/^\//, ''), url.origin));
    for (const { pathname, searchParams } of paths) {
      if (!/^\/(?:m\/)?song$/i.test(pathname)) continue;
      const id = [...searchParams].find(([key]) => key.toLowerCase() === 'id')?.[1];
      if (/^\d+$/.test(id) && positiveSongID(+id)) return { kind: 'song', id: +id };
    }
  }
}

async function waitForFreeSheet() {
  while (dialog.open || preferences.open) {
    const sheet = dialog.open ? dialog : preferences;
    await new Promise((ok) => sheet.addEventListener('close', ok, { once: true }));
  }
}
function offerLaunchLink(link) {
  const song = link.kind === 'song';
  modal(
    song ? '发现网易云歌曲链接' : '发现一起听邀请',
    '<p>' +
      (song
        ? '是否在 Kotobuki 中打开剪贴板里的歌曲？'
        : '是否查看剪贴板里的一起听邀请？加入前仍可核对邀请链接。') +
      '</p><div class="accountDone">' +
      pill('dismiss', '忽略') +
      '<button type="button" class="pill primary" id="openLaunchLink">' +
      (song ? '打开歌曲' : '查看邀请') +
      '</button></div>',
  );
  const open = $('#openLaunchLink');
  open.onclick = () => {
    dialog.close();
    if (song) go('song', { id: link.id });
    else togetherRoom.open(link.url).catch(problem);
  };
  dialog.addEventListener(
    'close',
    () => {
      open.onclick = null;
    },
    { once: true },
  );
}
function launchInspector(read) {
  let inspected = false;
  return async () => {
    if (inspected) return;
    inspected = true;
    if (prefs.clipboardOnLaunch !== true) return;
    let link;
    try {
      link = parseLaunchLink(await read());
    } catch {
      toast('未能读取剪贴板，可在通用设置中关闭启动识别。');
      return;
    }
    if (!link) return;
    await waitForFreeSheet();
    if (prefs.clipboardOnLaunch === true) offerLaunchLink(link);
  };
}
async function launchPrompts() {
  if (isTest) return;
  const inspect = launchInspector(() => navigator.clipboard.readText());
  if (prefs.clipboardOnLaunch === true) {
    if (document.hasFocus()) await inspect();
    else window.addEventListener('focus', () => inspect().catch(problem), { once: true });
  }
  if (prefs.autoUpdate) await checkUpdate(false);
}
