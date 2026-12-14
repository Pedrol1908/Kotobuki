'use strict';
// The player renders the sheet. Only the private WebView2 pane hosts NetEase.
let activeLogin;
let startingLogin = Promise.resolve();
function cancelLogin() {
  const login = activeLogin;
  activeLogin = null;
  login?.unmount?.();
  if (login?.attempt != null) rpc('cancelLogin', { attempt: login.attempt }).catch(() => {});
}
function currentLogin(login) {
  return activeLogin === login && dialog.open && modalId === login.modal;
}
function mountOfficial(login) {
  const host = $('#officialPane');
  let frame, last;
  function position() {
    if (!currentLogin(login)) return;
    const r = host.getBoundingClientRect();
    const bounds = [r.left, r.top, r.right, r.bottom]
      .map((v) => Math.max(0, Math.round(v * devicePixelRatio)))
      .join(',');
    if (bounds !== last && r.width > 0 && r.height > 0) {
      last = bounds;
      web('signin:' + login.attempt + ':' + login.method + ':' + bounds);
    }
  }
  function schedule() {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(position);
  }
  const observer = new ResizeObserver(schedule);
  observer.observe(host);
  window.addEventListener('resize', schedule);
  dialog.addEventListener('animationend', schedule);
  position();
  login.unmount = () => {
    observer.disconnect();
    window.removeEventListener('resize', schedule);
    dialog.removeEventListener('animationend', schedule);
    cancelAnimationFrame(frame);
    web('signin:' + login.attempt + ':close');
    login.unmount = null;
  };
}
function beginLogin(login) {
  const step = startingLogin.then(async () => {
    if (!currentLogin(login)) return;
    const attempt = await rpc('beginLogin', { web: login.browser });
    if (!currentLogin(login)) {
      await rpc('cancelLogin', { attempt }).catch(() => {});
      return;
    }
    login.attempt = attempt;
    if (login.browser) mountOfficial(login);
  });
  startingLogin = step.catch(() => {});
  return step;
}
async function finishLogin(login) {
  login.unmount?.();
  login.saving = true;
  const root = $('#modal');
  $('#qrText').textContent = '账号已验证，正在保存…';
  dialog.classList.add('savingLogin');
  root.inert = true;
  let user;
  try {
    user = await rpc('commitLogin', { attempt: login.attempt });
  } finally {
    dialog.classList.remove('savingLogin');
    root.inert = false;
  }
  if (!currentLogin(login)) return;
  activeLogin = null;
  dialog.close();
  toast('已登录 ' + user.nickname);
  const { library } = activateAccount(user);
  refreshSettings();
  const page = route;
  await library;
  if (profile === user && route === page) render(route);
}
async function runLogin(login) {
  if (!login || login.busy || !currentLogin(login)) return;
  if (login.method === 'sms' && !login.consent) return;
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
          await beginLogin(login);
          if (!currentLogin(login)) return;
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
      if (reply.state === 'verified') return await finishLogin(login);
      if (reply.state === 'confirmed') {
        login.confirmed = true;
        qr.innerHTML = '<i class="spinner"></i>';
        continue;
      }
      if (reply.state === 'reauthorize') {
        login.ended = true;
        const official = $('[data-a=webLogin]', dialog);
        official.textContent = '打开网易云官方扫码';
        official.classList.add('primary');
        qr.replaceChildren(official);
        status.textContent = '网易云未完成授权（8821），旧码已停用。可使用官方扫码或重新获取二维码。';
        $('[data-a=account]', dialog).hidden = false;
        official.focus();
        return;
      }
      if (reply.state === 'expired') {
        login.ended = true;
        qr.replaceChildren();
        status.textContent = '二维码已过期。';
        $('[data-a=account]', dialog).hidden = false;
        return;
      }
      if (reply.state === 'closed' || reply.state === 'unavailable') {
        login.ended = true;
        login.unmount?.();
        qr.replaceChildren();
        status.textContent = reply.message || '登录窗口已关闭。';
        retry.hidden = false;
        return;
      }
      if (reply.img) qr.innerHTML = `<img class="qr" alt="扫码登录" src="${esc(reply.img)}">`;
      if (reply.state === 'web') {
        login.ready = !!reply.ready;
        status.textContent = login.ready ? '正在等待网易云登录结果…' : '正在连接网易云音乐…';
      } else if (reply.state === 'scanned') {
        login.scanned = true;
        status.textContent = '已扫码，请在手机上确认登录。';
      } else if (reply.state === 'waiting') {
        status.textContent = login.scanned
          ? '已扫码，正在等待网易云返回授权结果…'
          : '使用网易云音乐 App 扫描二维码。';
      } else throw Error('无法识别网易云登录状态');
      await login.delay(login.browser ? 400 : 1000);
    }
  } catch (e) {
    if (!currentLogin(login)) return;
    login.unmount?.();
    // Retry with a new pane unless the server already holds a session.
    if (login.browser && !login.confirmed && !login.saving) login.ended = true;
    if (!qr.querySelector('img')) qr.replaceChildren();
    status.textContent = (login.confirmed && !login.saving ? '已确认，账号验证失败。' : '') + e.message;
    retry.textContent = login.saving ? '重新保存' : login.confirmed ? '重新验证' : '重试';
    retry.hidden = false;
  } finally {
    login.busy = false;
    login.saving = false;
  }
}
function termsMarkup() {
  const link = (key, title) => `<button data-a="open" data-v="${key}">${title}</button>`;
  return `<div class="smsTerms"><p>使用短信验证码登录前，请阅读网易云音乐的<br>${link('terms', '服务条款')}、${link('privacy', '隐私政策')}和${link('children', '儿童隐私政策')}。</p>${pill('acceptSms', '同意并继续', '', '', 'primary')}</div>`;
}
function signInSheet(method = 'qr', delay = wait, consent = false, previous = 'qr') {
  accountRevision++;
  const website = method === 'web',
    sms = method === 'sms',
    terms = sms && !consent;
  const tab = (value, title) =>
    `<button role="tab" aria-selected="${method === value}" tabindex="${method === value ? 0 : -1}" aria-controls="loginBody" data-a="loginMethod" data-v="${value}">${title}</button>`;
  const picker = website
    ? ''
    : `<div class="loginPicker" role="tablist" aria-label="登录方式">${tab('qr', '扫码登录')}${tab('sms', '短信验证码')}</div>`;
  const inner = terms
    ? termsMarkup()
    : `<div id="qr"><i class="spinner"></i></div>
    <p id="qrText" role="status" aria-live="polite">${method === 'qr' ? '正在生成二维码…' : '正在连接网易云音乐…'}</p>
    ${pill('retryLogin', '重试', '', '', 'primary')}${method === 'qr' ? pill('account', '重新获取二维码') : ''}`;
  const bottom = website ? pill('returnLogin', '返回其他登录方式') : pill('webLogin', '使用网页登录');
  const m = modal(
    '登录网易云音乐',
    `${picker}<section id="loginBody" role="tabpanel" aria-label="${website ? '网页登录' : sms ? '短信验证码' : '扫码登录'}">
    ${!terms && method !== 'qr' ? '<div id="officialPane"></div>' : ''}${inner}</section>
    <div class="loginFooter">${bottom}</div>`,
  );
  dialog.classList.add('loginSheet');
  $('.modalHead', dialog).innerHTML = '<button data-a="dismiss">取消</button><h2>登录网易云音乐</h2>';
  const refresh = $('[data-a=account]', dialog);
  if (refresh) refresh.hidden = true;
  const pickerEl = $('.loginPicker', dialog);
  if (pickerEl)
    pickerEl.onkeydown = (e) => {
      if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return;
      e.preventDefault();
      const target = e.key === 'Home' ? 'qr' : e.key === 'End' ? 'sms' : sms ? 'qr' : 'sms';
      if (target !== method) dispatch('loginMethod', target);
    };
  activeLogin = { method, previous, consent, delay, modal: m, browser: method !== 'qr' };
  if (!terms) return runLogin(activeLogin);
}
function switchLogin(method) {
  const last = activeLogin;
  if (!last || last.saving) return;
  const result = signInSheet(
    method,
    last.delay,
    last.consent,
    method === 'web' ? last.method : last.previous,
  );
  $('.loginPicker [aria-selected="true"]', dialog)?.focus({ preventScroll: true });
  return result;
}
Object.assign(actions, {
  loginMethod: (method) => method !== activeLogin?.method && switchLogin(method),
  webLogin: () => switchLogin('web'),
  returnLogin: () => switchLogin(activeLogin?.previous || 'qr'),
  acceptSms: () => {
    if (activeLogin?.method !== 'sms' || activeLogin.consent) return;
    activeLogin.consent = true;
    return switchLogin('sms');
  },
  retryLogin: () => (activeLogin?.ended ? switchLogin(activeLogin.method) : runLogin(activeLogin)),
});
