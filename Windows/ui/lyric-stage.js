'use strict';

// Full-canvas lyric modes share the desktop transport and keep the ordinary
// list renderer for the inspector, mini window and tracks without timing.
const lyricStage = (() => {
  const host = $('#lyricStage'),
    surface = $('#pvSurface');
  const { chars, chunks, mix, increment } = lyricTypography;
  const { min, max, floor } = Math;
  const clamp = (x, lo, hi) => min(max(x, lo), hi);
  let mode = '',
    lastLine,
    previousIndex = -1,
    tap,
    hideTimer,
    sky,
    field = [],
    serial = 0;
  function currentMode() {
    if (!immersiveOpen || sideMode !== 'lyrics' || isMini() || !lyrics.length || lyrics[0].plain) return '';
    if (prefs.style === 'pv') return textPV.enabled() ? 'pv' : '';
    return ['eva', 'skyline'].includes(prefs.style) ? prefs.style : '';
  }
  function controls(hidden) {
    clearTimeout(hideTimer);
    document.body.classList.toggle('pvClean', !!hidden);
    if (mode === 'skyline' && !hidden)
      hideTimer = setTimeout(() => {
        if (
          document.querySelector('dialog[open]') ||
          document.activeElement?.matches(
            '#playerColumn :focus-visible,#switcher :focus-visible,#frame :focus-visible',
          )
        )
          controls(false);
        else controls(true);
      }, 3000);
  }
  function gesture(event) {
    clearTimeout(tap);
    if (event.detail === 0 || event.detail >= 2) {
      if (mode) actions.line(event.target.closest('[data-seek]')?.dataset.seek ?? Math.max(0, lineIndex));
    } else
      tap = setTimeout(() => {
        if (mode) {
          controls(!document.body.classList.contains('pvClean'));
          if (mode === 'eva') syncLyrics(true);
        }
      }, 260);
  }
  surface.onclick = gesture;
  host.onclick = gesture;
  function activate(next) {
    if (next === mode) return;
    mode = next;
    clearTimeout(tap);
    lastLine = null;
    previousIndex = -1;
    field = [];
    serial = 0;
    sky = null;
    host.replaceChildren();
    eva.reset();
    host.hidden = !mode || mode === 'pv';
    host.dataset.style = mode;
    surface.hidden = !mode;
    surface.removeAttribute('aria-label');
    document.body.classList.toggle('stageOpen', !!mode);
    controls(false);
    applyAwake();
    if (mode === 'skyline') {
      host.innerHTML =
        '<div class="skyField" aria-hidden="true"></div><div class="skyMain" aria-hidden="true"></div>';
      sky = { field: $('.skyField', host), main: $('.skyMain', host) };
    }
  }
  function hide() {
    textPV.hide();
    if (mode !== currentMode()) activate('');
  }
  function fragments(text) {
    const list = text.split(/[\s\p{P}]+/u).flatMap((part) => chunks(chars(part), max(1, prefs.skyChars)));
    return list.length <= 4 ? list : Array.from({ length: 4 }, (_, i) => list[floor((i * list.length) / 4)]);
  }
  function makeFragment(value) {
    const seed = BigInt.asUintN(64, BigInt(++serial) * increment);
    const unit = (mask) => Number(mix(seed ^ mask) % 10000n) / 10000;
    const x = Math.random(),
      y = Math.random();
    const el = document.createElement('span');
    el.textContent = value;
    el.style.left = x * 100 + '%';
    el.style.top = y * 100 + '%';
    const item = {
      el,
      age: 0,
      base: 0.82 + unit(0xbf58476d1ce4e5b9n) * 0.36,
      alpha: 0.15 + unit(0xd6e8feb86659fd93n) * 0.09,
      tilt: unit(0xa0761d6478bd642fn) * 2 - 1,
      dx: (x < 0.5 ? 1 : -1) * (6 + unit(0xe7037ed1a0b428dbn) * 12),
      dy: (y < 0.5 ? -1 : 1) * (2 + unit(0x8ebc6af09c88c6e3n) * 4),
    };
    sky.field.append(el);
    return item;
  }
  function ambient(line, changed, ms) {
    const added = changed ? fragments(line.text).map(makeFragment) : [];
    const old = field;
    if (changed) for (const item of field) item.age++;
    field = [...field.filter((x) => x.age <= 3), ...added].slice(-max(1, prefs.skyLimit));
    for (const { el } of old.filter((item) => !field.includes(item))) {
      el.classList.add('departing');
      motion.animate(
        el,
        'sky-exit',
        [{}, { opacity: 0, scale: 1.2, filter: 'blur(9px)' }],
        ms,
        'ease-out',
        0,
        () => el.remove(),
      );
    }
    for (const item of field) {
      const { el, base, age, tilt, dx, dy, alpha } = item;
      el.style.fontSize = prefs.skyAmbient + 'px';
      el.style.opacity = alpha * [1, 0.86, 0.62, 0.36][age] * prefs.skyOpacity;
      el.style.filter = 'blur(' + [0.4, 1.1, 2.4, 4.6][age] * prefs.skyBlur + 'px)';
      el.style.rotate = tilt * prefs.skyTilt + 'deg';
      el.style.scale = base * [0.78, 1, 1.26, 1.6][age];
      el.style.setProperty('--dx', dx * prefs.skyDrift + 'px');
      el.style.setProperty('--dy', dy * prefs.skyDrift + 'px');
      if (added.includes(item) && old.length)
        motion.animate(el, 'sky-enter', [{ opacity: 0, filter: 'blur(12px)', scale: 0.72 }, {}], ms);
    }
  }
  // Same peak, saturation and neutral bias as ArtworkAccentColorProvider.
  function readableAccent(rgb) {
    if (max(...rgb) <= 0.04) return [0.86, 0.86, 0.86];
    const l = rgb[0] * 0.2126 + rgb[1] * 0.7152 + rgb[2] * 0.0722;
    let c = rgb.map((x) => l + (x - l) * 1.35);
    const peak = max(...c);
    if (peak < 0.76) c = c.map((x) => (x * 0.76) / max(0.01, peak));
    if (max(...c) - min(...c) < 0.08) return Array(3).fill(clamp(l + 0.28, 0.74, 0.92));
    return c.map((x) => clamp(x, 0, 1));
  }
  function sampleAccent(img) {
    let rgb = [0, 0, 0];
    if (img)
      try {
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = 32;
        const c = canvas.getContext('2d');
        c.drawImage(img, 0, 0, 32, 32);
        const pixels = c.getImageData(0, 0, 32, 32).data;
        for (let i = 0; i < pixels.length; i += 4)
          for (let k = 0; k < 3; k++) rgb[k] += pixels[i + k] / (255 * 1024);
      } catch {
        rgb = [0, 0, 0];
      }
    const color = readableAccent(rgb).map((x) => Math.round(x * 255));
    host.style.setProperty('--sky-color', 'rgb(' + color.join(',') + ')');
  }
  function skyLayout(index, changed) {
    const line = lyrics[index],
      next = lyrics[index + 1],
      { main } = sky;
    const duration = (next ? next.at - line.at : line.len) || 3000;
    const ms = clamp(duration * 0.72, 60, 460),
      fieldMs = clamp(duration * 0.65, 80, 820);
    const previous = main.querySelector('.skyCurrent');
    const preview = main.querySelector('.skyPreview');
    const same = changed && previousIndex + 1 === index && !!preview;
    const before = same ? preview.getBoundingClientRect() : null;
    const row = (line, role) => {
      const el = document.createElement('div');
      el.className = 'line ' + role;
      el.innerHTML = '<span>' + lyricUnits(line) + '</span>';
      return el;
    };
    const focus = row(line, 'active skyCurrent'),
      upcoming = next ? row(next, 'skyPreview') : null;
    main.replaceChildren(focus);
    if (upcoming) main.append(upcoming);
    main.style.width = prefs.skyWidth * 100 + '%';
    main.style.fontSize = prefs.skySize + 'px';
    const ratio = prefs.skyNext / prefs.skySize;
    if (upcoming) {
      const offset =
        (focus.offsetHeight * prefs.skyScale) / 2 + prefs.skyGap + (upcoming.offsetHeight * ratio) / 2;
      upcoming.style.top = 'calc(50% + ' + offset + 'px)';
      upcoming.style.scale = ratio;
      upcoming.style.opacity = prefs.skyPreview;
      if (changed)
        motion.animate(
          upcoming,
          'sky-preview',
          [{ opacity: 0, transform: 'translateY(' + max(prefs.skyNext * 3.4, 72) + 'px)' }, {}],
          ms,
        );
    }
    if (previous && changed) {
      const exit = previous.cloneNode(true);
      exit.classList.remove('skyCurrent');
      exit.classList.add('skyOld');
      main.append(exit);
      motion.animate(
        exit,
        'sky-exit',
        [
          {},
          {
            opacity: 0,
            filter: 'blur(' + max(prefs.skySize * 0.12, 7) + 'px)',
            transform: 'translateY(-' + max(prefs.skySize * 0.55, 28) + 'px)',
          },
        ],
        ms,
        undefined,
        0,
        () => exit.remove(),
      );
    }
    if (changed) {
      const from = before ? before.y + before.height / 2 - innerHeight / 2 : max(prefs.skyNext * 3.4, 72);
      motion.animate(
        focus,
        'sky-focus',
        [
          {
            opacity: same ? prefs.skyPreview : 0,
            transform: 'translateY(' + from + 'px) scale(' + (same ? ratio : 1) + ')',
            color: 'white',
          },
          {},
        ],
        ms,
      );
    }
    host.style.setProperty('--sky-ms', fieldMs + 'ms');
    ambient(line, changed, fieldMs);
    Object.assign(sky, { focus, duration, ms });
  }
  function sync(pos, index, force) {
    const nextMode = currentMode();
    activate(nextMode);
    textPV.sync(pos, index, force);
    if (!mode || mode === 'pv') return;
    index = max(0, index);
    const line = lyrics[index],
      changed = lastLine !== line;
    if (force || changed) {
      const subtitle = mode === 'eva' && prefs.translate ? line.translation : lyrics[index + 1]?.text;
      surface.setAttribute('aria-label', [line.text, subtitle].filter(Boolean).join(' · '));
      if (mode === 'eva') eva.draw(host, lyrics, index, changed);
      else skyLayout(index, changed);
      previousIndex = index;
      lastLine = line;
    }
    if (sky) {
      const ratio = motion.reduce.matches
        ? 0
        : clamp((pos - line.at - sky.ms) / max(1, sky.duration - sky.ms), 0, 1);
      sky.focus.style.scale = 1 + (prefs.skyScale - 1) * ratio;
      motion.words(sky.focus, pos, force || changed);
    }
  }
  return {
    sync,
    hide,
    sampleAccent,
    visible: () => !!currentMode(),
    get skyline() {
      return mode === 'skyline';
    },
    get opaque() {
      return mode === 'pv' || mode === 'eva';
    },
    ...(isTest ? { fragments, readableAccent } : {}),
  };
})();
