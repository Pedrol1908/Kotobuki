'use strict';

// Timing and physics follow MeloXDesktop's DesktopPlayerMotion,
// DesktopNowPlayingReverseMotion, AppleMusicLyricsMotionProfile and line planner.
const motion = (() => {
  const reduce = matchMedia('(prefers-reduced-motion: reduce)');
  const running = new Set();
  const slots = new WeakMap();
  const smooth = 'cubic-bezier(.22,.8,.24,1)';
  const clamp = (v, max = 1) => Math.max(0, Math.min(max, v));

  // Unit step of m*x'' + c*x' + k*x = k, initially at rest. The browser
  // interpolates between these samples on its compositor timeline.
  function spring(m, k, c, seconds) {
    const a = c / (2 * m),
      q = k / m - a * a,
      b = Math.sqrt(Math.abs(q));
    const points = Array.from({ length: 65 }, (_, i) => {
      const t = (i / 64) * seconds;
      if (i === 64) return 1;
      const osc =
        b < 1e-6
          ? 1 + a * t
          : q > 0
            ? Math.cos(b * t) + (a / b) * Math.sin(b * t)
            : Math.cosh(b * t) + (a / b) * Math.sinh(b * t);
      return +(1 - Math.exp(-a * t) * osc).toFixed(6);
    });
    return CSS.supports('animation-timing-function', 'linear(0,1)')
      ? 'linear(' + points.join(',') + ')'
      : smooth;
  }
  const slide = spring(1, 439, 41.05, 0.3);
  const present = spring(1, 350, 40, 0.57);
  const changing = spring(1, 100, 18, 0.81);
  document.documentElement.style.setProperty('--line-curve', changing);
  const catchUp = spring(2, 260, 50, 0.94);
  const flowSprings = new Map();
  // The new desktop profile uses a 0.55 s response at 0.75 bounce.
  // Count wrapped primary rows and give subtitle rows less visual weight.
  function flowCurve(row) {
    const rows = (el) =>
      Math.max(1, Math.round(el.offsetHeight / parseFloat(getComputedStyle(el).lineHeight)));
    const weight = Math.min(
      3.2,
      rows(row.firstElementChild) +
        Array.from(row.children)
          .filter((n) => n.tagName === 'SMALL')
          .reduce((sum, n) => sum + rows(n) * 0.45, 0),
    );
    if (!flowSprings.has(weight)) {
      const response = 0.55 * (0.86 + 0.1 * (weight - 1)),
        speed = 0.5 / response;
      const damping = 15 * speed * (1 - 0.55 * 0.45 ** 2);
      const seconds = 12.6 / damping;
      flowSprings.set(weight, [spring(0.9, 90 * speed * speed, damping, seconds), seconds * 1000]);
    }
    return flowSprings.get(weight);
  }
  function timedCurve(seconds) {
    const f = clamp((seconds - 0.2) / 0.55);
    const w = (2 * Math.PI) / (0.48 + 0.27 * f);
    const damping = (0.9 - 0.12 * f) * w;
    const duration = 7 / damping;
    return [spring(1, w * w, 2 * damping, duration), duration * 1000];
  }

  function animate(el, key, frames, ms, easing = smooth, delay = 0, done) {
    if (!slots.has(el)) slots.set(el, new Map());
    const map = slots.get(el);
    const old = map.get(key);
    if (old) {
      old.cancel();
      running.delete(old);
      map.delete(key);
    }
    if (reduce.matches || !ms) {
      done?.();
      return;
    }
    const anim = el.animate(frames, { id: key, duration: ms, easing, delay, fill: 'backwards' });
    map.set(key, anim);
    running.add(anim);
    const cleanup = () => {
      running.delete(anim);
      if (map.get(key) !== anim) return;
      map.delete(key);
      done?.();
    };
    anim.onfinish = cleanup;
    anim.oncancel = cleanup;
    return anim;
  }
  reduce.addEventListener('change', () => {
    if (reduce.matches) for (const anim of running) anim.finish();
  });
  // Retarget from the actual presentation frame, even during an exit delay.
  function layer(el, show, kind, alternate = false, done) {
    if (show === (!el.hidden && !el.inert)) return;
    const wasHidden = el.hidden;
    const style = getComputedStyle(el);
    const from = wasHidden ? 0 : +style.opacity;
    const off =
      kind === 'player'
        ? 'translateY(100%)'
        : kind === 'side'
          ? 'translateX(100%)'
          : 'scale(' + (alternate ? 0.92 : 0.9) + ')';
    const start = wasHidden ? off : style.transform;
    el.hidden = false;
    el.inert = !show;
    const close = () => {
      if (!show) el.hidden = true;
      done?.();
    };
    const isSheet = kind === 'player' || kind === 'side';
    const delay = !alternate && show && kind === 'lyrics' ? 70 : 0;
    const ms = kind === 'side' ? 280 : isSheet ? 300 : alternate ? 440 : 570;
    const easing = kind === 'side' ? 'ease-in-out' : isSheet ? slide : alternate ? smooth : present;
    if (!isSheet) {
      const opacityMs = kind === 'lyrics' ? 180 : 300;
      const fadeDelay = show && kind === 'queue' ? 100 : delay;
      // Keep an exiting layer transparent until its spring has settled.
      el.style.opacity = show ? '1' : '0';
      animate(el, 'fade', [{ opacity: from }, { opacity: +show }], opacityMs, 'ease-in-out', fadeDelay);
    }
    const slideAnimation = animate(
      el,
      'layer',
      [{ transform: start }, { transform: show ? 'none' : off }],
      ms,
      easing,
      delay,
      close,
    );
    if (!show && slideAnimation) {
      // Keep a dismissed sheet off screen until the finish callback hides it.
      slideAnimation.effect.updateTiming({ fill: 'both' });
      slideAnimation.addEventListener('finish', () => slideAnimation.cancel(), { once: true });
    }
  }
  function leavePage(el, back) {
    if (!el.firstElementChild || reduce.matches) return;
    const anim = animate(
      el,
      'page',
      [
        { opacity: getComputedStyle(el).opacity, transform: getComputedStyle(el).transform },
        { opacity: 0.32, transform: 'translateX(' + (back ? 12 : -12) + 'px)' },
      ],
      95,
      'ease-in',
    );
    anim.effect.updateTiming({ fill: 'forwards' });
    // Do not block navigation if the window is minimized mid-transition.
    return Promise.race([anim.finished.catch(() => {}), wait(125)]);
  }
  function enterPage(el, back) {
    for (const a of el.getAnimations()) if (a.id === 'page') a.cancel();
    animate(
      el,
      'page',
      [
        { opacity: 0.15, transform: 'translateX(' + (back ? -20 : 20) + 'px)' },
        { opacity: 1, transform: 'none' },
      ],
      300,
    );
  }

  // The scroll offset owns hit testing and keyboard/wheel accessibility.
  // Apply the inverse movement to each visible row, then spring it to zero.
  // Never read back all row rectangles on every audio frame.
  function focus(box, index, force, manual, reason = '') {
    const row = box.children[Math.max(index, 0)];
    if (!row || !box.clientHeight) return;
    const previous = box.focusIndex;
    const compact = !!box.closest('#panel,#miniPanel');
    const apple = prefs.style === 'apple';
    const flow = apple && prefs.melisma;
    const height = box.clientHeight,
      top = box.scrollTop;
    let anchor = (height - row.offsetHeight) / 2;
    if (flow) anchor = height * 0.35 - row.offsetHeight / 2;
    else if (apple && compact) anchor = Math.min(69.734375, height * 0.24);
    else if (apple && innerWidth > 710) {
      const center = parseFloat($('#immersive').style.getPropertyValue('--cover-center'));
      anchor = Math.max(0, center - $('#stage').offsetTop - row.offsetHeight / 2);
    }
    const dest = clamp(row.offsetTop - anchor, Math.max(0, box.scrollHeight - height));
    box.focusIndex = index;
    if (manual) return;
    const delta = dest - top;
    if (Math.abs(delta) < 0.5 && !force) return;
    const canMove = previous != null && !reduce.matches && Math.abs(delta) >= 0.5;
    if (!canMove || !apple || (flow && reason === 'seek')) {
      if (flow && force)
        for (const a of box.getAnimations({ subtree: true })) if (a.id === 'cascade') a.cancel();
      box.scrollTo({
        top: dest,
        behavior: canMove && !force && prefs.style === 'eva' ? 'smooth' : 'instant',
      });
      return;
    }
    const old = lyrics[previous],
      next = lyrics[index];
    const [curve, duration] = flow
      ? flowCurve(row)
      : force
        ? [catchUp, 940]
        : old?.timed && next?.timed
          ? timedCurve((next.at - old.at - old.len) / 1000)
          : [changing, 810];
    const step = compact ? (delta < 0 ? 10 : 20) : delta < 0 ? 25 : 50;
    const far = Math.abs(delta) > height;
    const low = Math.min(far ? dest : top, dest),
      high = Math.max(far ? dest : top, dest) + height;
    let first = Math.max(index, 0),
      last = first;
    while (first > 0 && box.children[first].offsetTop > low) first--;
    while (last + 1 < box.children.length && box.children[last + 1].offsetTop < high) last++;
    const rows = [];
    let lag = 0,
      increment = 50;
    for (let i = first; i <= last; i++) {
      const line = box.children[i];
      const ongoing = slots.get(line)?.has('cascade');
      const y = ongoing ? parseFloat(getComputedStyle(line).translate.split(' ')[1]) || 0 : 0;
      const order = delta < 0 ? last - i : i - (previous >= first && previous <= last ? previous : first);
      let delay = Math.max(0, order - 1) * step;
      if (flow) {
        if (reason === 'tap') {
          const exit = Math.max(0, i - first) * 18;
          delay =
            delta < 0
              ? Math.min(600, (last - i) * 30)
              : i < index
                ? Math.min(70, exit)
                : Math.min(550, Math.min(80, (index - first) * 18) + (i - index) * 55);
        } else {
          delay = lag;
          if (line.offsetTop + line.offsetHeight >= dest) {
            lag += increment;
            if (i >= index) increment /= 1.05;
          }
        }
      }
      rows.push([line, y, delay]);
    }
    box.scrollTop = dest;
    const shift = far ? Math.sign(delta) * height * 0.33 : box.scrollTop - top;
    for (const [line, y, delay] of rows) {
      animate(
        line,
        'cascade',
        [{ translate: '0px ' + (shift + y) + 'px' }, { translate: '0px 0px' }],
        duration,
        curve,
        force && reason !== 'tap' ? Math.min(85, delay) : delay,
      );
    }
  }

  function smoother(value) {
    const t = clamp(value);
    return t * t * t * (t * (t * 6 - 15) + 10);
  }
  function words(active, pos, reset) {
    if (!active?.firstElementChild || !prefs.word) return;
    const state = (active.progress ??= Array.from(active.firstElementChild.children, (el) => ({
      el,
      at: +el.dataset.at,
      len: Math.max(1, +el.dataset.len),
      long: +el.dataset.len >= 950 && !!el.textContent.trim(),
      progress: -1,
    })));
    for (const w of state) {
      const t = clamp((pos - w.at) / w.len);
      if (w.long && (reset || w.emphasis || (t > 0 && t < 1))) {
        // LyricLongToneEmphasis uses a symmetric quintic envelope. A seek,
        // pause or speed change never leaves a wall-clock tween running.
        const x = clamp((pos - w.at) / Math.max(1000, w.len));
        const envelope = smoother(1 - Math.abs(2 * x - 1));
        const amount = smoother((w.len - 950) / (2800 - 950));
        if (envelope !== w.emphasis) {
          w.el.style.setProperty('--expansion', 1 + 0.14 * envelope * (0.7 + 0.3 * amount));
          w.el.style.setProperty('--glow-size', 5 + 7 * envelope * (0.32 + 0.38 * amount) + 'px');
          w.emphasis = envelope;
        }
      }
      if (!reset && t === w.progress) continue;
      const lit = t > 0 && t < 1;
      w.el.style.setProperty('--progress', t.toFixed(4));
      if (reset || lit !== (w.progress > 0 && w.progress < 1)) {
        w.el.classList.toggle('lit', lit);
        w.el.classList.toggle('long', lit && w.long);
      }
      w.progress = t;
    }
  }
  function interlude(el, pos, start, end) {
    const gap = end - start;
    const visible = prefs.countdown && gap >= 4500 && pos >= start && pos < end - 300;
    if (!visible) {
      if (!el.hidden) el.hidden = true;
      return;
    }
    el.hidden = false;
    // Three breathing dots, timed to the music so pause and seek work too.
    const t = pos - start,
      cue = gap - 1800;
    const breathCount = Math.max(1, Math.floor(cue / 4000));
    const scale =
      t < cue
        ? 1.05 - 0.15 * Math.cos((2 * Math.PI * t * breathCount) / cue)
        : 1.2 - clamp((t - cue - 1000) / 500);
    for (let i = 0; i < 3; i++) {
      const dot = el.children[i];
      const fill = clamp((t - 1000 - ((cue - 1000) * i) / 3) / 800);
      dot.style.opacity = (0.1 + 0.9 * fill) * (1 - clamp((t - cue - 1000) / 300));
      dot.style.scale = reduce.matches ? 1 : scale;
    }
  }
  return { animate, layer, leavePage, enterPage, focus, words, interlude, reduce };
})();
