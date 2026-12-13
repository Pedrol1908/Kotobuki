'use strict';
// The floating window never loads the library, playback session or account state.
const panelChannel = new BroadcastChannel('Kotobuki');
const post = (s) => window.chrome.webview.postMessage(s);
const byId = (id) => document.getElementById(id);
const body = document.body;
const content = byId('content');
const controls = byId('controls');
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const art = document.querySelector('#back img');
let lastHeight,
  lastLine,
  lastArt,
  lastLock,
  lineMotion,
  hoverMotion,
  pointerInside = false;
function measure() {
  const height = Math.max(72, Math.ceil(content.getBoundingClientRect().height));
  if (lastHeight !== height) post('height:' + height);
  lastHeight = height;
}
function hover(enter) {
  pointerInside = enter;
  const visible = enter || controls.matches(':focus-visible, :has(:focus-visible)');
  if (body.classList.contains('hover') === visible) return;
  const before = byId('lyric').getBoundingClientRect().top;
  body.classList.toggle('hover', visible);
  byId('song').hidden = !visible || !byId('song').textContent;
  hoverMotion?.cancel();
  measure();
  if (!reduced.matches) {
    const shift = before - byId('lyric').getBoundingClientRect().top;
    hoverMotion = content.animate([{ translate: '0 ' + shift + 'px' }, { translate: '0 0' }], {
      duration: 160,
      easing: 'ease-out',
    });
  }
}
function setText(id, value) {
  const node = byId(id);
  if (node.textContent !== value) node.textContent = value;
  node.hidden = !value;
}
function button(id, label, path) {
  const b = byId(id);
  if (b.title === label && b.hasAttribute('aria-label')) return;
  b.title = label;
  b.setAttribute('aria-label', label);
  b.querySelector('path').setAttribute('d', path);
}
function renderPanel(data) {
  const p = data.style;
  document.documentElement.dataset.theme = data.theme;
  body.dataset.back = p.floatBack;
  const shadow =
    p.floatEffect === 'shadow'
      ? '0 1px 3px #0000009e'
      : p.floatEffect === 'glow'
        ? '0 0 8px color-mix(in srgb, currentColor 48%, transparent)'
        : 'none';
  for (const [name, value] of Object.entries({
    ink: p.floatInk,
    alpha: p.floatAlpha,
    blur: p.floatBlur + 'px',
    corner: p.floatCorner + 'px',
    gap: p.floatGap + 'px',
    align: p.floatAlign,
    scale: p.floatScale,
    weight: p.floatWeight,
    shadow,
  }))
    body.style.setProperty('--' + name, value);
  const url = p.floatBack === 'blurredArtwork' ? data.art : '';
  if (url !== lastArt) {
    art.hidden = true;
    lastArt = url;
    if (url) art.src = url;
    else art.removeAttribute('src');
  }
  setText('song', data.name || '');
  byId('song').hidden = !data.name || !body.classList.contains('hover');
  setText('lyric', data.text || (data.pending ? '•••' : '暂无歌词'));
  setText('translation', p.floatTranslate ? data.translation || '' : '');
  setText('nextLine', p.floatNext ? data.next || '' : '');
  if (lastLine !== data.key) {
    lineMotion?.cancel();
    if (!reduced.matches && lastLine != null)
      lineMotion = byId('lyric').animate(
        [
          { opacity: 0.14, translate: '0 9px' },
          { opacity: p.floatInk, translate: '0 0' },
        ],
        { duration: 380, easing: 'cubic-bezier(.22,1.18,.36,1)' },
      );
    lastLine = data.key;
  }
  byId('next').disabled = !data.canNext;
  button(
    'toggle',
    data.playing ? '暂停' : '播放',
    data.playing ? 'M5 4h4v16H5zM15 4h4v16h-4z' : 'M5 4 20 12 5 20Z',
  );
  if (lastLock !== p.floatLocked) {
    lastLock = p.floatLocked;
    body.classList.toggle('locked', lastLock);
    button(
      'lock',
      lastLock ? '解锁歌词位置' : '锁定歌词位置',
      lastLock ? 'M5 10h14v11H5zM8 10V6a4 4 0 1 1 8 0v4' : 'M5 10h14v11H5zM8 10V6a4 4 0 0 1 8 0',
    );
    post(lastLock ? 'lock' : 'unlock');
  }
  const first = !body.classList.contains('ready');
  body.classList.add('ready');
  measure();
  if (first) post('panel-ready');
}
art.onload = () => {
  art.hidden = false;
};
art.onerror = () => {
  art.hidden = true;
};
byId('edges').innerHTML = ['n', 's', 'e', 'w', 'nw', 'ne', 'se', 'sw']
  .map((k) => '<i data-edge="' + k + '"></i>')
  .join('');
body.addEventListener('mousedown', (e) => {
  if (e.button !== 0 || e.target.closest('#controls') || lastLock) return;
  e.preventDefault();
  post(e.target.dataset.edge ? 'edge-' + e.target.dataset.edge : 'move-window');
});
controls.addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b || b.disabled) return;
  if (b.id === 'close') post('close');
  else panelChannel.postMessage(b.id);
});
controls.addEventListener('focusin', () => hover(pointerInside));
controls.addEventListener('focusout', () => queueMicrotask(() => hover(pointerInside)));
window.chrome.webview.addEventListener('message', ({ data }) => {
  if (data === 'enter' || data === 'leave') hover(data === 'enter');
});
const observer = new ResizeObserver(() => {
  if (body.classList.contains('ready')) measure();
});
observer.observe(content);
panelChannel.onmessage = ({ data }) => {
  if (data?.type === 'lyrics') renderPanel(data);
};
if (location.search === '?test') {
  const script = document.createElement('script');
  script.src = 'floating-probe.js';
  document.head.append(script);
}
panelChannel.postMessage('refresh');
window.addEventListener('pagehide', () => panelChannel.close());
