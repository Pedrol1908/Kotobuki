'use strict';

// LyricsSelectionManager counts extended grapheme clusters, excluding line breaks.
// Keep a snapshot so a track change cannot silently replace an open selection.
const lyricShare = (() => {
  const limit = 150;
  function selection(lines, initial) {
    const lengths = lines.map((text) => lyricTypography.chars(text).length);
    const prefix = [0];
    for (const n of lengths) prefix.push(prefix.at(-1) + n);
    const valid = (i) => Number.isInteger(i) && lengths[i] <= limit;
    let range = valid(initial) ? [initial, initial] : null;
    const count = ([a, b]) => prefix[b + 1] - prefix[a];
    function state(i) {
      if (!valid(i)) return 'disabled';
      if (!range) return 'selectable';
      const [a, b] = range;
      if (i >= a && i <= b) return a === b ? 'single' : i === a ? 'first' : i === b ? 'last' : 'middle';
      return count([Math.min(a, i), Math.max(b, i)]) > limit ? 'replaceable' : 'selectable';
    }
    function select(i, replace = false) {
      const row = state(i);
      if (row === 'disabled' || (row === 'replaceable' && !replace)) return false;
      if (replace || !range) range = [i, i];
      else if (row === 'single') range = null;
      else if (row === 'selectable') range = [Math.min(range[0], i), Math.max(range[1], i)];
      else range = [i, i];
      return true;
    }
    return {
      state,
      select,
      get count() {
        return range ? count(range) : 0;
      },
      get lines() {
        return range ? range[1] - range[0] + 1 : 0;
      },
      get text() {
        return range
          ? lines
              .slice(range[0], range[1] + 1)
              .join('\n')
              .trim()
          : '';
      },
    };
  }
  function payload(t, excerpt) {
    return {
      title: [t.name, artist(t)].filter(Boolean).join(' · '),
      text: excerpt,
      ...(isOnline(t) ? { url: 'https://music.163.com/song?id=' + t.id } : {}),
    };
  }
  function open(index = Math.max(0, lineIndex)) {
    const t = nowTrack();
    if (!t || !lyrics.length) return toast('暂无可分享的歌词');
    if (isMini()) return toast('请在主窗口分享歌词');
    const lines = lyrics.map((l) => l.text),
      model = selection(lines, index);
    const rows = lines
      .map((text, i) => '<button type="button" data-row="' + i + '">' + esc(text) + '</button>')
      .join('');
    modal(
      '分享歌词',
      '<div class="excerpt"><div class="excerptSong">' +
        img(cover(t), 128) +
        '<div><b>' +
        esc(t.name) +
        '</b><small>' +
        esc(artist(t)) +
        '</small></div></div>' +
        '<div class="excerptCount" aria-live="polite"><b></b><small></small></div>' +
        '<div class="excerptLines">' +
        rows +
        '</div>' +
        '<div class="row excerptButtons">' +
        pill('excerptCopy', '复制歌词') +
        pill('excerptSend', '分享歌词', '', '', 'primary') +
        '</div></div>',
    );
    const box = $('.excerptLines'),
      buttons = Array.from(box.children);
    function update() {
      buttons.forEach((el, i) => {
        const state = model.state(i);
        el.disabled = state === 'disabled';
        el.dataset.position = state;
        el.setAttribute('aria-pressed', String(['first', 'middle', 'single', 'last'].includes(state)));
        el.title = el.disabled ? '单行超过 150 个字符' : state === 'replaceable' ? '替换之前的选择' : '';
      });
      $('.excerptCount b').textContent = model.lines ? '已选择 ' + model.lines + ' 行歌词' : '未选择歌词';
      $('.excerptCount small').textContent = model.lines
        ? model.count + ' / ' + limit + ' 个字符'
        : '选择要分享的歌词';
      for (const b of $$('.excerptButtons button')) b.disabled = !model.lines;
    }
    box.onclick = (e) => {
      const row = e.target.closest('[data-row]');
      if (!row) return;
      const i = Number(row.dataset.row);
      if (
        !model.select(i) &&
        model.state(i) === 'replaceable' &&
        confirm('与当前选段合并会超过 150 个字符。替换之前的选择？')
      )
        model.select(i, true);
      update();
      row.scrollIntoView({ block: 'nearest' });
    };
    const share = async (full) => {
      if (!model.lines) return;
      const info = payload(t, model.text);
      if (full && navigator.share && (!navigator.canShare || navigator.canShare(info))) {
        try {
          await navigator.share(info);
          dialog.close();
          return;
        } catch (err) {
          if (err.name === 'AbortError') return;
          if (err.name !== 'NotAllowedError' && err.name !== 'NotSupportedError') throw err;
        }
      }
      await copyText(full ? [info.text, info.title, info.url].filter(Boolean).join('\n') : info.text);
    };
    actions.excerptCopy = () => share(false);
    actions.excerptSend = () => share(true);
    dialog.addEventListener(
      'close',
      () => {
        if (dialog.open) return;
        delete actions.excerptCopy;
        delete actions.excerptSend;
      },
      { once: true },
    );
    update();
    const selected = buttons[index] || buttons[0];
    box.scrollTop = selected.offsetTop - box.offsetTop - (box.clientHeight - selected.offsetHeight) / 2;
  }
  actions.shareLyrics = () => open();
  let press, suppressed;
  function cancel() {
    if (!press) return;
    clearTimeout(press.timer);
    press.el.classList.remove('pressing');
    press = null;
  }
  document.addEventListener('pointerdown', (e) => {
    cancel();
    suppressed = null;
    if (!prefs.longPressShare || e.button !== 0 || isMini() || dialog.open || preferences.open) return;
    const el = e.target.closest('[data-a="line"],#pvSurface,.evaFooter');
    if (!el) return;
    const index = Number(el.dataset.seek ?? el.dataset.v ?? Math.max(0, lineIndex)),
      source = lyrics;
    el.classList.add('pressing');
    press = {
      el,
      id: e.pointerId,
      x: e.clientX,
      y: e.clientY,
      timer: setTimeout(() => {
        cancel();
        if (
          !el.isConnected ||
          el.closest('[hidden],[inert]') ||
          source !== lyrics ||
          dialog.open ||
          preferences.open
        )
          return;
        suppressed = el;
        open(index);
      }, 500),
    };
  });
  document.addEventListener('pointermove', (e) => {
    if (press?.id === e.pointerId && Math.hypot(e.clientX - press.x, e.clientY - press.y) > 10) cancel();
  });
  for (const event of ['pointerup', 'pointercancel', 'wheel'])
    document.addEventListener(event, cancel, { passive: true });
  window.addEventListener('blur', cancel);
  document.addEventListener(
    'click',
    (e) => {
      if (suppressed?.contains(e.target) && e.detail) {
        e.preventDefault();
        e.stopImmediatePropagation();
        suppressed = null;
      }
    },
    true,
  );
  return isTest ? { selection, payload, open } : {};
})();
