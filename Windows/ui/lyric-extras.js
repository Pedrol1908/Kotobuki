'use strict';

const floatKeys = Object.keys(defaults).filter((k) => k.startsWith('float'));
function floatingPreferences() {
  const out = Object.fromEntries(floatKeys.map((k) => [k, prefs[k]]));
  for (const [k, min, max] of [
    ['floatInk', 0.5, 1],
    ['floatScale', 0.5, 2],
    ['floatAlpha', 0, 1],
    ['floatGap', 2, 18],
    ['floatCorner', 0, 28],
    ['floatBlur', 8, 40],
  ]) {
    out[k] = Number.isFinite(out[k]) ? Math.min(max, Math.max(min, out[k])) : defaults[k];
  }
  return out;
}

function noticeText(song, line, next, p) {
  const name = song.name || 'Kotobuki';
  const text = line?.text?.trim() || name;
  const author = artist(song);
  const replace = (pattern, fallback) =>
    pattern
      .replace(/\{(歌名|歌词|作者)\}/g, (_, k) => ({ 歌名: name, 歌词: text, 作者: author })[k])
      .trim() || fallback;
  const title = replace(p.notifyTitle, name);
  const subtitle = p.notifySubtitle ? replace(p.notifyArtist, author) : '';
  const lines = [text],
    translation = line?.translation?.trim(),
    following = next?.text?.trim();
  if (translation && translation !== text && ['translation', 'both'].includes(p.notifyContent))
    lines.push(translation);
  if (following && following !== text && ['next', 'both'].includes(p.notifyContent))
    lines.push('下一句：' + following);
  return { title, subtitle, body: lines.join('\n') };
}
function createLyricNotices(publish) {
  let active = null,
    songID = null,
    last = '';
  function clear() {
    active?.close();
    active = null;
    last = '';
    songID = null;
  }
  function present(p, song, index, lines, playing, front) {
    if (!p.notifyLyrics || !song || !(front ? p.notifyForeground : p.notifyBackground)) return clear();
    if (!playing) {
      if (p.notifyDismiss || songID !== song.id) clear();
      return;
    }
    const line = lines[index];
    if (!line && !p.notifyFallback) return clear();
    const { title, subtitle, body } = noticeText(song, line, lines[index + 1], p);
    const image = p.notifyArtwork && cover(song) ? imgUrl(cover(song), 160) : '';
    const key = JSON.stringify([song.id, index, title, subtitle, body, image]);
    if (key === last) return;
    clear();
    try {
      active = publish(title, {
        body: [subtitle, body].filter(Boolean).join('\n'),
        tag: 'kotobuki-lyric',
        silent: true,
        renotify: false,
        ...(image ? { icon: image } : {}),
      });
      if (!active) return;
      last = key;
      songID = song.id;
      active.onclick = () => web('show-main');
    } catch {
      clear();
    }
  }
  function update() {
    present(prefs, nowTrack(), lineIndex, lyrics, !audio.paused, document.hasFocus() && !document.hidden);
  }
  return { present, clear, update };
}
const lyricNotices = createLyricNotices((title, opts) => {
  if (isTest || !('Notification' in window) || Notification.permission !== 'granted') return null;
  return new Notification(title, opts);
});

const lyricWeights = { 300: '细体', 400: '常规', 500: '中等', 600: '半粗体', 700: '粗体', 800: '特粗体' };
function segment(k, title, options) {
  return (
    '<div class="setting"><span>' +
    esc(title) +
    '</span><div class="segments" role="group" aria-label="' +
    esc(title) +
    '" data-choice="' +
    k +
    '">' +
    Object.entries(options)
      .map(
        ([value, label]) =>
          '<button data-a="lyricChoice" data-v="' +
          value +
          '" aria-pressed="' +
          (prefs[k] === value) +
          '">' +
          esc(label) +
          '</button>',
      )
      .join('') +
    '</div></div>'
  );
}
actions.lyricChoice = (v, b) => {
  const { choice } = b.parentElement.dataset;
  if (!['floatAlign', 'floatEffect', 'theme'].includes(choice)) return;
  prefs[choice] = v;
  for (const item of b.parentElement.children) item.setAttribute('aria-pressed', String(item === b));
  if (choice === 'theme') applyTheme();
  broadcast();
  persist();
};
function lyricValue(n, unit) {
  return unit === '%' ? Math.round(n * 100) + '%' : n + ' ' + unit;
}
function lyricSlider(k, label, min, max, step = 1, unit = 'pt') {
  return slider(k, label, min, max, step).replace(
    /<output>.*?<\/output>/,
    '<output data-unit="' + unit + '">' + lyricValue(prefs[k], unit) + '</output>',
  );
}
function noticeField(k, label) {
  return (
    '<label class="setting"><span>' +
    label +
    '</span><input type="text" data-pref="' +
    k +
    '" maxlength="90" value="' +
    esc(prefs[k]) +
    '"></label>'
  );
}
function extensionSettings() {
  return (
    '<div class="lyricExtension"><h3>悬浮歌词</h3>' +
    toggleSetting('floatTranslate', '显示翻译') +
    toggleSetting('floatNext', '显示下一句') +
    segment('floatAlign', '文字对齐', { left: '居左', center: '居中', right: '居右' }) +
    '<h3>文字样式</h3>' +
    selectSetting('floatWeight', '字重', lyricWeights) +
    segment('floatEffect', '文字效果', { none: '无', shadow: '阴影', glow: '辉光' }) +
    lyricSlider('floatScale', '歌词大小', 0.5, 2, 0.05, '%') +
    lyricSlider('floatInk', '文字不透明度', 0.5, 1, 0.05, '%') +
    lyricSlider('floatGap', '行间距', 2, 18) +
    '<h3>背景</h3>' +
    selectSetting('floatBack', '背景样式', {
      transparent: '透明',
      material: '系统材质',
      light: '浅色',
      dark: '深色',
      blurredArtwork: '模糊封面',
    }) +
    lyricSlider('floatAlpha', '背景强度', 0, 1, 0.05, '%') +
    '<div class="artBlur" ' +
    (prefs.floatBack === 'blurredArtwork' ? '' : 'hidden') +
    '>' +
    lyricSlider('floatBlur', '封面模糊', 8, 40) +
    '</div>' +
    lyricSlider('floatCorner', '窗口圆角', 0, 28) +
    '<div class="setting"><span>窗口大小</span><small>拖动窗口边缘调整</small></div>' +
    toggleSetting('floatLocked', '锁定歌词位置') +
    '<div class="setting">' +
    pill('floating', '打开悬浮歌词') +
    pill('resetFloating', '恢复悬浮歌词默认设置') +
    '</div>' +
    '<h3>通知歌词</h3>' +
    toggleSetting('notifyLyrics', '启用歌词通知') +
    toggleSetting('notifyArtwork', '显示歌曲封面') +
    toggleSetting('notifyForeground', '在 Kotobuki 前台弹出') +
    toggleSetting('notifyBackground', '在后台播放时弹出') +
    toggleSetting('notifyDismiss', '暂停时撤回通知') +
    '<details><summary>通知内容</summary>' +
    noticeField('notifyTitle', '标题') +
    toggleSetting('notifySubtitle', '显示副标题') +
    noticeField('notifyArtist', '副标题') +
    '<small>标题与副标题支持 {歌词}、{歌名}、{作者} 占位符。</small>' +
    selectSetting('notifyContent', '正文内容', {
      current: '仅当前歌词',
      translation: '当前歌词与翻译',
      next: '当前歌词与下一句',
      both: '当前歌词、翻译与下一句',
    }) +
    toggleSetting('notifyFallback', '无歌词时显示歌曲信息') +
    '</details></div>'
  );
}
actions.resetFloating = () => {
  for (const k of floatKeys) prefs[k] = defaults[k];
  persist();
  broadcast();
  for (const box of $$('.lyricExtension')) box.outerHTML = extensionSettings();
};

const lyricPages = {
  appearance: '排版',
  content: '内容',
  interaction: '交互',
  animation: '动画',
  extensions: '扩展',
};
function lyricSettings() {
  return '<div class="lyricOptions">' + lyricPage('appearance') + '</div>';
}
function lyricPage(page) {
  const section = {
    appearance: lyricAppearance,
    content: lyricContent,
    interaction: lyricInteraction,
    animation: lyricAnimation,
    extensions: extensionSettings,
  }[page];
  return tabset(lyricPages, page, 'lyricPage') + '<div class="lyricBody">' + section() + '</div>';
}
function renderLyricsPage(box, page) {
  if (!box) return;
  box.innerHTML = lyricPage(page);
  motion.animate($('.lyricBody', box), 'page', [{ opacity: 0.25 }, { opacity: 1 }], 160);
}
actions.lyricPage = (page, b) => renderLyricsPage(b.closest('.lyricOptions'), page);
const lyricInfo = (label, value) =>
  '<div class="setting"><span>' + label + '</span><small>' + value + '</small></div>';
function lyricLayoutOptions() {
  if (prefs.motionPreset !== 'custom')
    return prefs.melisma
      ? ''
      : lyricInfo('字重', '粗体') + lyricInfo('非焦点缩放', '98%') + lyricInfo('焦点规则', '与封面中心对齐');
  return (
    (prefs.melisma
      ? ''
      : selectSetting('lyricWeight', '字重', lyricWeights) +
        lyricSlider('focusScale', '当前行缩放', 1, 1.5, 0.01, '%') +
        lyricSlider('lineSpace', '行间距', 20, 64) +
        lyricSlider('focusY', '焦点垂直位置', 0.05, 0.8, 0.01, '%')) +
    lyricSlider('baseBlur', '基础模糊', 0, 2, 0.05) +
    (prefs.melisma
      ? ''
      : lyricSlider('distanceBlur', '距离模糊增幅', 0, 1.5, 0.05, '%') +
        lyricSlider('dimAmount', '非焦点暗化', 0, 1, 0.05, '%'))
  );
}
function optionVisible(keys) {
  return keys.split(' ').some((k) => prefs[k]);
}
function conditionalSettings(keys, html) {
  return (
    '<div data-show-when="' + keys + '"' + (optionVisible(keys) ? '' : ' hidden') + '>' + html + '</div>'
  );
}
function lyricContent() {
  const ranges = { all: '全部歌词', focused: '仅当前句' };
  return (
    '<h3>翻译与注音</h3>' +
    toggleSetting('roma', '显示罗马音') +
    conditionalSettings(
      'roma',
      selectSetting('romaRange', '罗马音显示范围', ranges) +
        lyricSlider('romaScale', '罗马音大小', 0.5, 0.8, 0.05, '%') +
        lyricSlider('romaAlpha', '罗马音亮度', 0.4, 0.9, 0.05, '%'),
    ) +
    toggleSetting('translate', '显示翻译') +
    conditionalSettings(
      'translate',
      selectSetting('translationRange', '翻译显示范围', ranges) +
        lyricSlider('translationScale', '翻译大小', 0.5, 0.8, 0.05, '%') +
        lyricSlider('translationAlpha', '翻译亮度', 0.4, 0.9, 0.05, '%'),
    ) +
    lyricSourceSettings() +
    '<h3>演唱者布局</h3>' +
    toggleSetting('duet', '合唱分栏') +
    '<h3>逐字歌词</h3>' +
    toggleSetting('word', '逐字高亮与长音膨胀') +
    toggleSetting('pseudoTiming', '逐行歌词估算逐字时间') +
    conditionalSettings(
      'word pseudoTiming',
      '<h3>高亮</h3>' +
        selectSetting('lift', '逐字抬升', { word: '按词', char: '按字', off: '关闭' }) +
        lyricSlider('gradientWidth', '高亮渐变宽度', 0.4, 3, 0.05, '%') +
        lyricSlider('gradientReduction', '渐变缩减', 0, 1, 0.05, '%') +
        '<h3>长音与辉光</h3>' +
        selectSetting('longMode', '长音检测', { char: '按字', word: '按词' }) +
        lyricSlider('longThreshold', '长音阈值', 300, 1500, 50, 'ms') +
        lyricSlider('expansion', '长音膨胀', 0, 0.15, 0.01, '%') +
        toggleSetting('glow', '逐字辉光') +
        conditionalSettings(
          'glow',
          toggleSetting('glowOnlyLong', '仅长音发光') +
            lyricSlider('glowPower', '辉光强度', 0.4, 1.6, 0.05, '%'),
        ),
    )
  );
}
function lyricInteraction() {
  return (
    '<h3>浏览与跳转</h3>' +
    toggleSetting('tapSeek', '点击歌词定位（全屏动效双击）') +
    toggleSetting('followLyrics', '自动跟随播放') +
    conditionalSettings('followLyrics', lyricSlider('followDelay', '恢复跟随延迟', 1, 10, 1, '秒')) +
    toggleSetting('longPressShare', '长按歌词分享') +
    '<h3>同步</h3>' +
    lyricSlider('offset', '歌词提前量', 0, 5000, 100, 'ms') +
    toggleSetting('timedOffset', '逐字歌词也应用提前量') +
    toggleSetting('systemLyrics', '窗口标题与系统播放信息显示歌词')
  );
}
function lyricAnimation() {
  const fps = selectSetting('lyricHz', '刷新率', {
    30: '30 FPS',
    60: '60 FPS',
    90: '90 FPS',
    120: '120 FPS',
  });
  if (prefs.melisma)
    return (
      fps +
      lyricInfo('渲染方式', '新版流动歌词') +
      lyricInfo('焦点位置', '35%') +
      lyricInfo('弹簧响应', '0.55 秒') +
      lyricInfo('逐行初始延迟', '50 ms') +
      '<small>切换到旧版流动歌词并选择自定义预设，可以单独调整逐行移动和回弹。</small>'
    );
  if (prefs.motionPreset !== 'custom')
    return (
      fps +
      lyricInfo('正向逐行延迟', '50 ms') +
      lyricInfo('反向逐行延迟', '25 ms') +
      lyricInfo('前两行', '同时启动') +
      lyricInfo('换行弹簧', '1 / 100 / 18') +
      lyricInfo('精确逐字行', '动态行间隔') +
      lyricInfo('提前滚动', '100 ms') +
      lyricInfo('焦点模糊过渡', '120 ms')
    );
  return (
    fps +
    '<h3>移动</h3>' +
    lyricSlider('delayPerLine', '基础逐行延迟', 0, 100, 1, 'ms') +
    lyricSlider('delayIncrease', '逐行延迟增量', 0, 100, 1, 'ms') +
    lyricSlider('followingDelay', '后续行起始延迟', 0, 200, 1, 'ms') +
    lyricSlider('catchRatio', '追赶完成比例', 0.5, 1, 0.01, '%') +
    lyricSlider('chaseGradient', '追赶速度梯度', 0, 1, 0.01, '%') +
    lyricSlider('settle', '稳定时长', 0.2, 1.2, 0.01, '秒') +
    lyricSlider('snap', '直接定位阈值', 50, 500, 1, 'ms') +
    '<h3>回弹与焦点</h3>' +
    toggleSetting('movementBounce', '移动回弹') +
    conditionalSettings(
      'movementBounce',
      lyricSlider('bounceAmount', '最大回弹', 0, 0.8, 0.01, '%') +
        lyricSlider('bounceGradient', '回弹梯度', 0, 1, 0.01, '%'),
    ) +
    toggleSetting('scaleBounce', '缩放回弹') +
    conditionalSettings(
      'scaleBounce',
      lyricSlider('scaleDuration', '缩放时长', 0.15, 0.8, 0.01, '秒') +
        lyricSlider('scaleAmount', '缩放弹性', 0, 0.5, 0.01, '%'),
    ) +
    lyricSlider('focusLead', '焦点颜色提前量', -300, 300, 5, 'ms')
  );
}
