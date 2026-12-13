'use strict';
// EVALyricLayoutEngine and DeterministicRandom, from MeloX/Features/Player/Lyrics.
// All block coordinates are relative to the inset title area, excluding its footer.
const lyricTypography = (() => {
  const segmenter =
    typeof Intl.Segmenter === 'function' ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : null;
  const chars = (s) => (segmenter ? Array.from(segmenter.segment(s), (g) => g.segment) : Array.from(s));
  const increment = 0x9e3779b97f4a7c15n;
  function mix(seed) {
    let z = BigInt.asUintN(64, seed);
    z = BigInt.asUintN(64, (z ^ (z >> 30n)) * 0xbf58476d1ce4e5b9n);
    z = BigInt.asUintN(64, (z ^ (z >> 27n)) * 0x94d049bb133111ebn);
    return z ^ (z >> 31n);
  }
  function chunks(a, length) {
    const out = [];
    for (let i = 0; i < a.length; i += length) out.push(a.slice(i, i + length).join(''));
    return out;
  }
  function latin(s) {
    const visible = Array.from(s.replace(/[\s\p{P}]/gu, ''));
    return !!visible.length && visible.filter((x) => /[a-z]/i.test(x)).length / visible.length >= 0.7;
  }
  return { chars, mix, increment, chunks, latin };
})();
const eva = (() => {
  const { chars, mix, increment, chunks, latin } = lyricTypography;
  const { max, min, ceil, round, abs } = Math;
  const families = {
    solo: [3, 0xc2b2ae3d27d4eb4fn],
    latin: [3, 0x165667b19e3779f9n],
    long: [3, 0x85ebca77c2b2ae63n],
    short: [5, 0x27d4eb2f165667c5n],
  };
  const splitMix = (n) => mix(n + increment);
  const clean = (a) => a.join('').replace(/^[、，,。！？!?；;：:—–\s-]+|[、，,。！？!?；;：:—–\s-]+$/gu, '');
  const normalized = (s) => s.trim().replace(/\s+/g, ' ') || '……';
  function familyOf(s) {
    const n = chars(s).length;
    return n === 1 ? 'solo' : n > 7 && latin(s) ? 'latin' : n > 14 ? 'long' : 'short';
  }
  function variant(seed, family, sequence) {
    const [count, hash] = families[family];
    const order = Array.from({ length: count }, (_, i) => i);
    let state = splitMix(seed ^ hash ^ (BigInt(Math.floor(sequence / count)) * increment));
    for (let i = count - 1; i > 0; i--) {
      state = splitMix(state + BigInt(i));
      const j = Number(state % BigInt(i + 1));
      [order[i], order[j]] = [order[j], order[i]];
    }
    return order[sequence % count];
  }
  function latinLines(text, a) {
    const words = text.split(' ');
    if (words.length === 1) return chunks(a, 10);
    const limit = max(ceil(a.length / 3), 6);
    const lines = [];
    let current = '';
    for (const word of words) {
      const joined = current ? current + ' ' + word : word;
      if (current && chars(joined).length > limit) {
        lines.push(current);
        current = word;
      } else current = joined;
    }
    return [...lines, current];
  }
  function compose(text, family, v) {
    const a = chars(text),
      n = a.length;
    const blocks = [];
    function block(value, x, y, w, h, align, sizeScale, widthScale, vertical = false) {
      if (value) blocks.push({ value, x, y, w, h, align, sizeScale, widthScale, vertical });
    }
    const mark = (x, y, w, h) => block('、', x, y, w, h, 'center', 0.88, 0.7);
    if (family === 'solo')
      block(text, [0.04, 0.31, 0.58][v], 0.03, 0.38, 0.88, ['left', 'center', 'right'][v], 1, 0.86);
    else if (family === 'latin') {
      const lines = latinLines(text, a).map((line) => line.toUpperCase());
      const height = (v === 1 ? 0.84 : 0.88) / lines.length;
      if (v === 2) {
        block(lines[0], 0.03, 0.05, 0.94, 0.48, 'left', 1, 0.76);
        const h = 0.4 / max(1, lines.length - 1);
        lines
          .slice(1)
          .forEach((line, i) =>
            block(line, i % 2 ? 0.26 : 0.12, 0.55 + i * h, i % 2 ? 0.7 : 0.82, h * 1.04, 'right', 0.9, 0.82),
          );
      } else
        lines.forEach((line, i) => {
          if (v === 0)
            block(
              line,
              i % 2 ? 0.12 : 0.03,
              0.05 + i * height * 0.96,
              i % 2 ? 0.83 : 0.92,
              height * 1.08,
              i % 2 ? 'right' : 'left',
              i ? 0.88 : 1,
              i % 2 ? 0.74 : 0.84,
            );
          else
            block(
              line,
              i % 2 ? 0.18 : 0.1,
              0.08 + i * height * 0.96,
              i % 2 ? 0.64 : 0.8,
              height * 1.06,
              'center',
              i === lines.length - 1 ? 1.05 : 1,
              i % 2 ? 0.9 : 0.78,
            );
        });
    } else if (family === 'long') {
      if (v === 1) {
        [a.slice(0, ceil(n / 2)), a.slice(ceil(n / 2))].forEach(([first, ...other], i) => {
          const y = i ? 0.52 : 0.03;
          block(first, 0.03, y, 0.3, 0.4, 'left', 1, 0.84);
          block(other.join(''), 0.29, y + 0.08, 0.67, 0.29, 'right', 1, 0.82);
        });
      } else if (v === 0) {
        const rows = chunks(a, ceil(n / min(max(ceil(n / 6), 2), 5))),
          h = 0.88 / rows.length;
        rows.forEach((row, i) =>
          block(
            row,
            i % 3 ? 0.11 : 0.04,
            0.04 + i * h * 0.94,
            i % 3 ? 0.84 : 0.91,
            h * 1.08,
            i % 2 ? 'right' : 'left',
            i === rows.length - 1 ? 1.05 : 1,
            i % 2 ? 0.82 : 0.9,
          ),
        );
      } else {
        const columns = chunks(a, ceil(n / min(max(ceil(n / 7), 2), 4))),
          w = 0.82 / columns.length;
        columns.forEach((val, i) =>
          block(
            val,
            0.09 + (columns.length - i - 1) * w,
            i % 2 ? 0.13 : 0.04,
            w * 0.78,
            i % 2 ? 0.8 : 0.9,
            'center',
            1,
            i % 2 ? 0.84 : 0.94,
            true,
          ),
        );
      }
    } else {
      let split;
      if (v !== 3)
        for (let i = 1; i < n - 1; i++) {
          if (
            /[、，,。！？!?；;：:—–-]/u.test(a[i]) &&
            (split === undefined || abs(i - n / 2) < abs(split - n / 2))
          )
            split = i;
        }
      split ??= min(max(round(n * (v === 3 ? 0.78 : 0.42)), 1), n - 1);
      const lead = clean(a.slice(0, split)) || a[0],
        trail = clean(a.slice(split)) || a.at(-1);
      if (v === 0) {
        const tail = chars(trail),
          bend = Math.floor(tail.length / 2);
        block(lead, 0.01, 0.04, 0.49, 0.46, 'left', 1, 0.9);
        mark(0.39, 0.18, 0.18, 0.3);
        block(clean(tail.slice(0, bend)), 0.54, 0.03, 0.43, 0.43, 'right', 1.02, 0.9);
        block(clean(tail.slice(bend)), 0.72, 0.39, 0.25, 0.58, 'right', 1, 0.92, true);
      } else if (v === 1) {
        block(lead, 0.03, 0.05, 0.27, 0.88, 'left', 1, 0.92, true);
        mark(0.22, 0.5, 0.2, 0.31);
        block(trail, 0.34, 0.52, 0.62, 0.4, 'right', 1.04, 0.86);
      } else if (v === 2) {
        block(lead, 0.02, 0.06, 0.66, 0.42, 'left', 1.02, 0.88);
        mark(0.51, 0.12, 0.19, 0.3);
        block(trail, 0.7, 0.07, 0.27, 0.88, 'right', 1, 0.9, true);
      } else if (v === 3) {
        block(lead, 0.06, 0.06, 0.88, 0.44, 'left', 1, 0.82);
        block(trail, 0.08, 0.56, 0.52, 0.36, 'left', 1.08, 0.9);
      } else block(text, 0.36, 0.03, 0.28, 0.94, 'center', 1, 0.94, true);
    }
    return blocks;
  }
  let seed,
    source,
    layouts = [];
  function arrange(lines, index) {
    if (source !== lines) {
      source = lines;
      seed = isTest ? 42n : crypto.getRandomValues(new BigUint64Array(1))[0];
      const counts = { solo: 0, short: 0, long: 0, latin: 0 };
      layouts = lines.map((line) => {
        const text = normalized(line.text),
          family = familyOf(text);
        return { text, family, choice: variant(seed, family, counts[family]++) };
      });
    }
    return layouts[index];
  }
  function draw(host, lines, index, animate) {
    const { text, family, choice } = arrange(lines, index);
    const translation = prefs.translate && lines[index].translation;
    const foot = translation || lines[index + 1]?.text;
    const old = host.lastElementChild;
    const sheet = document.createElement('div');
    sheet.className = 'evaSheet';
    sheet.dataset.family = family;
    sheet.dataset.variant = choice;
    const art = document.createElement('div');
    art.className = 'evaCard';
    sheet.append(art);
    if (foot) {
      const footer = document.createElement('button');
      footer.className = 'evaFooter';
      footer.dataset.seek = translation ? index : index + 1;
      footer.textContent = foot;
      footer.setAttribute('aria-label', (translation ? '译文，' : '下一句，') + foot);
      footer.style.fontSize = (translation ? 24 : 27) + 'px';
      sheet.append(footer);
    }
    host.append(sheet);
    // Reserve the title area even for a long translation on a narrow window.
    if (foot) {
      const footer = sheet.lastElementChild;
      const size = parseFloat(footer.style.fontSize);
      while (footer.scrollHeight > footer.clientHeight + 1 && parseFloat(footer.style.fontSize) > size * 0.58)
        footer.style.fontSize = parseFloat(footer.style.fontSize) - 1 + 'px';
    }
    const { clientWidth: w, clientHeight: h } = art,
      scale = min(1.35, max(0.78, prefs.lyricSize / 26));
    for (const b of compose(text, family, choice)) {
      const el = document.createElement('span'),
        glyphs = chars(b.value),
        k = glyphs.length;
      const width = w * b.w,
        height = h * b.h;
      // CSS line boxes differ from SwiftUI glyph frames. Keep both ends
      // of vertical runs inside the title, even at Windows 150% scaling.
      const wanted =
        (b.vertical ? min(width * 1.05, (height / k) * 1.14) : height * 0.94) * b.sizeScale * scale;
      const roomY = 2 * h * min(b.y + b.h / 2, 1 - b.y - b.h / 2);
      const fs = min(wanted, roomY / (b.vertical ? 0.87 * k + 0.24 : 1.1));
      const isLatin = !b.vertical && latin(b.value);
      const tx = b.align === 'left' ? 0 : b.align === 'center' ? 0.5 : 1;
      const weight = isLatin ? 'bold' : '900';
      const sx = b.vertical
        ? b.widthScale
        : max(0.18, min(b.widthScale, width / max(fs * (isLatin ? 0.63 : 0.94) * k, 1)));
      el.style.cssText =
        'left:' +
        (w * b.x + tx * width) +
        'px;top:' +
        h * (b.y + b.h / 2) +
        'px;font-size:' +
        fs +
        'px;font-weight:' +
        weight +
        ';transform-origin:' +
        b.align +
        ' center;translate:' +
        -100 * tx +
        '% -50%;scale:' +
        sx +
        ' 1';
      if (b.vertical) {
        el.className = 'vertical';
        el.textContent = glyphs.join('\n');
      } else {
        if (isLatin) el.style.fontFamily = '"Times New Roman",serif';
        el.style.letterSpacing = (isLatin ? -0.035 : -0.065) + 'em';
        el.textContent = b.value;
      }
      art.append(el);
      if (!b.vertical && el.offsetWidth * sx > width) el.style.scale = width / el.offsetWidth + ' 1';
    }
    if (old && animate && !motion.reduce.matches) {
      old.inert = true;
      motion.animate(old, 'eva-exit', [{ opacity: 1 }, { opacity: 0 }], 140, 'ease-out', 0, () =>
        old.remove(),
      );
      motion.animate(sheet, 'eva-in', [{ opacity: 0 }, { opacity: 1 }], 140, 'ease-out');
    } else old?.remove();
    for (const el of Array.from(host.children).slice(0, -2)) el.remove();
  }
  function reset() {
    source = null;
    layouts = [];
  }
  return { draw, reset, ...(isTest ? { familyOf, variant, compose } : {}) };
})();
