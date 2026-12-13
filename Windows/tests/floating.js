'use strict';
// Available only to the integration-test loopback server and a hidden second WebView.
const reply = (values) => panelChannel.postMessage({ panelReport: values });
window.chrome.webview.addEventListener('message', ({ data }) => {
  if (data.startsWith('locked:')) reply({ locked: data === 'locked:true' });
});
panelChannel.addEventListener('message', ({ data }) => {
  if (!data?.probe) return;
  const probe = data.probe;
  if (probe === 'read') {
    const text = (id) => (byId(id).hidden ? '' : byId(id).textContent);
    const rect = controls.getBoundingClientRect();
    const computed = getComputedStyle(content);
    reply({
      read: data.id,
      lyric: text('lyric'),
      translation: text('translation'),
      next: text('nextLine'),
      name: text('song'),
      width: innerWidth,
      height: innerHeight,
      align: computed.textAlign,
      font: computed.fontSize,
      alpha: getComputedStyle(byId('back')).opacity,
      corner: getComputedStyle(byId('back')).borderRadius,
      hasArt: !!art.naturalWidth && !art.hidden,
      controls: rect.toJSON(),
      count: controls.children.length,
      canNext: !byId('next').disabled,
      playing: byId('toggle').title === '暂停',
      lock: body.classList.contains('locked'),
      visible: getComputedStyle(controls).opacity === '1',
      heightNeeded: lastHeight,
      animation: lineMotion?.effect?.getTiming()?.duration || 0,
      clickable:
        document.elementFromPoint(rect.left + 12, rect.top + 12)?.closest('button')?.id === 'showMain',
    });
  } else if (['enter', 'leave'].includes(probe)) hover(probe === 'enter');
  else if (['toggle', 'prev', 'next', 'lock', 'close'].includes(probe)) byId(probe).click();
  else if (['probe-lock', 'floating', 'floating-controls'].includes(probe)) post(probe);
});
reply({ ready: true });
