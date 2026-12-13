// PV Tool — Copyright (c) 2026 DanteAlighieri13210914.
// Windows Canvas 2D adaptation of MeloX TextPV. Non-Commercial License.
// This independent renderer has no access to the player's filesystem or session.
'use strict';
const TAU = Math.PI * 2,
  { sin, cos, abs, min, max, floor, ceil, pow, exp } = Math;
const clamp = (x) => max(0, min(1, x));
const ease = (x) => 1 - (1 - clamp(x)) ** 3;
const elastic = (x) => (x <= 0 ? 0 : x >= 1 ? 1 : pow(2, -10 * x) * sin(((10 * x - 0.75) * TAU) / 3) + 1);
const mod = (x, n) => ((x % n) + n) % n;
const weightOf = (family) =>
  /mono|courier/i.test(family)
    ? 'Consolas,monospace'
    : /serif/i.test(family)
      ? '"Yu Mincho","SimSun",serif'
      : '"Yu Gothic","Microsoft YaHei",sans-serif';
const glyphs =
  typeof Intl.Segmenter === 'function' ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : null;
function characters(text) {
  const s = text.trim().replace(/\s+/g, '');
  return glyphs ? Array.from(glyphs.segment(s), (v) => v.segment) : Array.from(s);
}
function seedHash(text) {
  let n = 0xcbf29ce484222325n;
  for (const b of new TextEncoder().encode(text)) n = BigInt.asUintN(64, (n ^ BigInt(b)) * 0x100000001b3n);
  return n;
}
// LyricParser.stableTextHash, TextPVSeed and DeterministicRandom.closedUnit.
// Cache repeated draws of the same line instead of mixing per particle/frame.
function randomTable(seed) {
  const values = new Map();
  return (i) => {
    if (values.has(i)) return values.get(i);
    let v = BigInt.asUintN(64, seed + BigInt(i) * 0x9e3779b97f4a7c15n);
    v = BigInt.asUintN(64, (v ^ (v >> 30n)) * 0xbf58476d1ce4e5b9n);
    v = BigInt.asUintN(64, (v ^ (v >> 27n)) * 0x94d049bb133111ebn);
    const value = Number((v ^ (v >> 31n)) % 10000n) / 9999;
    if (values.size < 65536) values.set(i, value);
    return value;
  };
}
const layerOrder = ['background', 'decoration', 'text', 'overlay'];
const layers = templates.map((t) =>
  layerOrder.flatMap((layer) => t.effects.filter((e) => e.layer === layer)),
);
const tiles = new WeakMap();
let line;
function paint(canvas, s) {
  const template = templates[s.style];
  if (!template || !s.text) return;
  const c = canvas.getContext('2d', { alpha: false });
  const W = canvas.clientWidth,
    H = canvas.clientHeight;
  if (!W || !H) return;
  const dpr = min(devicePixelRatio, 1920 / max(W, H), s.pixelRatio || devicePixelRatio);
  const cw = Math.round(W * dpr),
    ch = Math.round(H * dpr);
  if (canvas.width !== cw || canvas.height !== ch) {
    canvas.width = cw;
    canvas.height = ch;
  }
  c.setTransform(cw / W, 0, 0, ch / H, 0, 0);
  const w = W,
    h = H,
    x = w / 2,
    y = h / 2,
    m = min(w, h),
    r = Math.hypot(x, y);
  const id = JSON.stringify([s.start, s.text, s.previous, s.style, s.timing, s.occurrence]);
  if (id !== line?.id) {
    const p = { ...template.palette };
    const rgb = p.background
      .slice(1)
      .match(/../g)
      .map((a) => parseInt(a, 16));
    p.line = rgb[0] * 0.299 + rgb[1] * 0.587 + rgb[2] * 0.114 > 140 ? '#999999' : '#ffffff';
    const bits = new DataView(new ArrayBuffer(8));
    bits.setFloat64(0, s.start);
    const key = [
      s.timing || 'lrc',
      bits.getBigUint64(0),
      seedHash(s.text).toString(16),
      s.occurrence || 0,
    ].join(':');
    const seed = seedHash(key + (s.previous || '') + template.style);
    const tables = template.effects.map((_, i) => randomTable(seed + BigInt(i) * 0xd1b54a32d192ed03n));
    line = {
      id,
      p,
      tables,
      letters: characters(s.text),
      prev: characters(s.previous || ''),
      glyphs: new Map(),
    };
  }
  const { letters, prev, tables, p } = line;
  const n = letters.length,
    time = max(0, s.time),
    speed = s.speed,
    power = s.power,
    dt = max(0, time - s.start);
  const t = time * speed,
    beat = 0.5 * exp(-6 * mod((time * (template.bpm || 120)) / 60, 1));
  const color = (key, fallback = p.text) =>
    !key ? fallback : key.startsWith('$') ? p[key.slice(1)] || fallback : key;
  const at = (a, b, angle, fn) => {
    c.save();
    c.translate(a, b);
    c.rotate(angle);
    fn();
    c.restore();
  };
  const alpha = (v, fn) => {
    c.save();
    c.globalAlpha *= clamp(v);
    fn();
    c.restore();
  };
  const fill = (a, b, u, v, col) => {
    c.fillStyle = col;
    c.fillRect(a, b, u, v);
  };
  const border = (a, b, u, v, col, size = 1) => {
    c.strokeStyle = col;
    c.lineWidth = size;
    c.strokeRect(a, b, u, v);
  };
  function path(points, col, width = 1, solid = false) {
    c.beginPath();
    for (const [a, b] of points) c.lineTo(a, b);
    if (solid) {
      c.fillStyle = col;
      c.fill();
    } else {
      c.strokeStyle = col;
      c.lineWidth = width;
      c.stroke();
    }
  }
  const segment = (a, b, u, v, col, width) =>
    path(
      [
        [a, b],
        [u, v],
      ],
      col,
      width,
    );
  function circle(a, b, radius, col, width = 0) {
    c.beginPath();
    c.arc(a, b, max(0, radius), 0, TAU);
    if (width) {
      c.lineWidth = width;
      c.strokeStyle = col;
      c.stroke();
    } else {
      c.fillStyle = col;
      c.fill();
    }
  }
  function text(str, a, b, f, col, opts = {}) {
    if (!str || f < 0.3) return;
    const {
      rotation = 0,
      outline,
      lineWidth = 2,
      family = '',
      spacing = 0,
      weight = 800,
      anchor = 'center',
      fit = w * 0.94,
    } = opts;
    at(a, b, rotation, () => {
      c.font = weight + ' ' + f + 'px ' + weightOf(family);
      c.textAlign = anchor;
      c.textBaseline = 'middle';
      c.lineJoin = 'round';
      c.letterSpacing = spacing + 'px';
      if (outline) {
        c.lineWidth = lineWidth;
        c.strokeStyle = outline;
        c.strokeText(str, 0, 0, fit);
      }
      c.fillStyle = col;
      c.fillText(str, 0, 0, fit);
    });
  }
  function corners(a, b, u, v, len, col, lw) {
    for (const [ox, oy, dx, dy] of [
      [a, b, 1, 1],
      [a + u, b, -1, 1],
      [a, b + v, 1, -1],
      [a + u, b + v, -1, -1],
    ]) {
      path(
        [
          [ox, oy + dy * len],
          [ox, oy],
          [ox + dx * len, oy],
        ],
        col,
        lw,
      );
    }
  }
  // Reuse the outlined CJK glyph as the crayon rotates. Rasterize only the
  // ink, leaving particles, angles and offsets on the original audio clock.
  function crayonGlyph(ch, a, b, f, ink, family, width) {
    const side = Math.ceil(f * 1.65);
    const pixels = Math.min(384, Math.ceil(side * dpr));
    const key = JSON.stringify([ch, family, ink, width, pixels]);
    let tile = line.glyphs.get(key);
    if (!tile) {
      tile = document.createElement('canvas');
      tile.width = tile.height = pixels;
      const ctx = tile.getContext('2d');
      ctx.scale(pixels / side, pixels / side);
      ctx.font = '800 ' + f + 'px ' + weightOf(family);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.strokeStyle = p.secondary;
      ctx.fillStyle = ink;
      ctx.lineWidth = width;
      ctx.lineJoin = 'round';
      ctx.strokeText(ch, side / 2, side / 2);
      ctx.fillText(ch, side / 2, side / 2);
      if (line.glyphs.size >= 48) line.glyphs.delete(line.glyphs.keys().next().value);
      line.glyphs.set(key, tile);
    }
    c.drawImage(tile, a - side / 2, b - side / 2, side, side);
  }
  c.save();
  fill(0, 0, w, h, p.background);
  const post = template.postFX;
  if (post) {
    c.translate(x, y);
    c.rotate((post.tilt || 0) * 0.3);
    c.scale(1 + (post.zoom || 0) * 0.5, 1 + (post.zoom || 0) * 0.5);
    c.translate(-x, -y);
  }
  canvas.style.filter = post?.hueShift ? 'hue-rotate(' + post.hueShift + 'deg)' : '';
  for (const effect of layers[s.style]) {
    const { kind, config: g } = effect;
    const R = tables[template.effects.indexOf(effect)],
      S = (i) => 2 * R(i) - 1;
    c.save();
    const col = color(g.color),
      cx = (g.x ?? 0.5) * w,
      cy = (g.y ?? 0.5) * h;
    const f = g.fontSize || 70,
      count = g.count || 1,
      lw = g.lineWidth || 1;
    const family = g.fontFamily || 'Noto Serif JP';
    c.globalAlpha = g.alpha ?? 1;
    switch (kind) {
      case 'bigOutlineText': {
        const fs = min(h * 0.35, (w / max(n, 1)) * 0.7);
        letters.forEach((ch, i) => {
          const elapsed = max(0, dt * speed * 2.5 - i * g.staggerDelay * speed);
          const a = elastic(elapsed / 0.6);
          const sign = i % 2 ? 1 : -1;
          alpha(elapsed * 3, () =>
            text(
              ch,
              x + (i - (n - 1) / 2) * fs * 1.3,
              y + sign * fs * 0.25 + 80 * (1 - a),
              fs * (a * 1.05 + beat * 0.06),
              col,
              {
                family,
                rotation: (a - 1) * 0.4 * sign,
                outline: g.strokeColor,
                lineWidth: max(3, fs * 0.03),
              },
            ),
          );
        });
        break;
      }
      case 'shadowShapes': {
        g.shapes.forEach((q, i) => {
          const a = t * (0.6 + R(i * 4) * 0.8),
            phase = R(i * 4 + 1) * TAU;
          const side = q.size * m * (1 + sin(a + phase) * (0.08 + R(i * 4 + 2) * 0.08) * power);
          const u = side * (q.type === 'rect' ? 1.6 : 1),
            v = side * (q.type === 'rect' ? 0.4 : 1);
          const draw = (dx, dy, ink) =>
            at(q.x * w + dx, q.y * h + dy, q.rotation + sin(a * 0.7 + phase) * 0.05 * power, () =>
              fill(-u / 2, -v / 2, u, v, ink),
            );
          alpha(g.shadowAlpha, () => draw(g.shadowOffX, g.shadowOffY, g.shadowColor));
          draw(0, 0, col);
        });
        break;
      }
      case 'layeredText': {
        const a = clamp(dt * 3 * speed),
          v = 1 - (1 - a) ** 2;
        const offsets = [
          [0, 0],
          [-20, 15],
          [15, -10],
          [-10, -20],
        ];
        for (let j = g.maxLayers - 1; j >= 1; j--) {
          const [dx, dy] = offsets[j % 4];
          alpha(max(0.08, 0.55 - j * 0.18), () =>
            text(s.previous || s.text, x + dx, y + dy, f * [1, 1.35, 0.75, 1.15][j % 4], col, {
              spacing: 8,
              family,
            }),
          );
        }
        alpha(dt * 5 * speed, () =>
          text(s.text, x, y, f * v * (a < 0.8 ? 1 + 0.15 * sin(a * 3 * Math.PI) : 1), col, {
            family,
            spacing: 8,
          }),
        );
        break;
      }
      case 'heroText':
      case 'cuteOutlineText': {
        const size =
          f *
          (g.animation === 'breathe' ? 1 + sin(t * g.animationSpeed * TAU) * g.animationAmount * power : 1);
        text(s.text, cx, cy, size, color(g.fillColor, col), {
          family: g.fontFamily || 'Noto Sans JP',
          weight: g.fontWeight,
          spacing: g.letterSpacing || 0,
          outline: g.strokeColor,
          lineWidth: g.strokeWidth,
        });
        break;
      }
      case 'waveText': {
        const spread = w * g.charSpreadFrac;
        letters.forEach((ch, i) => {
          const a = max(0, dt - i * 0.15),
            v = clamp(a * 3),
            u = v * (1 + 0.4 * sin(v * Math.PI * 3) * (1 - v));
          alpha(a * 5, () =>
            text(
              ch,
              n > 1 ? x + spread * (i / (n - 1) - 0.5) : x,
              y + g.staggerY * (i % 2 ? 1 : -1) + 60 * (1 - clamp(a * 4)) ** 2,
              f * u * 1.1,
              col,
              {
                family,
                rotation: (1 - clamp(a * 2.5)) * 0.6 * (i % 2 ? -1 : 1),
                outline: '#0005',
                lineWidth: 2,
              },
            ),
          );
        });
        break;
      }
      case 'glowTextCards': {
        const cols = g.charsPerRow || 5,
          rows = ceil(n / cols),
          pad = g.cardPadding ?? 18,
          gap = (f + 2 * pad) * 1.08;
        const scale = min(1, (w * 0.86) / (min(cols, n) * gap), (h * 0.85) / (rows * gap));
        at(cx, cy, 0, () => {
          c.scale(scale, scale);
          letters.forEach((ch, i) => {
            const row = floor(i / cols),
              colsInRow = min(cols, n - row * cols);
            const v = clamp((dt - i * (g.staggerDelay ?? 0.06)) * speed * 3);
            if (!v) return;
            const k = ease(v) * (1 + sin(v * Math.PI) * 0.05);
            const fs = f * (1 + sin(i * 2.7 + 0.5) * (g.sizeVariance ?? 0.3));
            const box = (fs + 2 * pad) * k;
            const a =
              ((i % cols) - (colsInRow - 1) / 2) * gap +
              sin(i * 3.5) * (g.staggerX ?? 12) +
              power * 2 * sin(t + i);
            const b =
              (row - (rows - 1) / 2) * gap + cos(i * 2.5) * (g.staggerY ?? 8) + power * 2 * cos(t + i);
            c.save();
            c.shadowColor = color(g.glowColor, g.cardColor);
            c.shadowBlur = 16 * (g.glowAlpha ?? 0.6);
            fill(a - box / 2, b - box / 2, box, box, color(g.cardColor, p.secondary));
            c.restore();
            text(ch, a, b, fs * k, color(g.textColor), { family });
          });
        });
        break;
      }
      case 'staggeredText': {
        const duration = g.modeDuration || 3,
          trans = g.transition || 0.4;
        const mode = floor(dt / duration) % 5,
          el = mod(dt, duration),
          slots = [];
        const per = g.colChars || 5,
          cols = ceil(n / per);
        letters.forEach((ch, i) => {
          let a,
            b,
            font = f;
          if (mode < 2) {
            const fn = mode === 0 ? sin : cos;
            a = w * (mode === 0 ? 0.12 : 0.88) + (mode === 0 ? 1 : -1) * i * f * 0.4 + fn(i * 3.7) * f * 0.3;
            b = h * 0.16 + i * f * 0.48;
            font *= 0.7 + fn(i * 2.3) * 0.4;
          } else if (mode < 4) {
            a = x + ((cols - 1) / 2 - floor(i / per)) * f * 1.3;
            b = y + ((i % per) - (min(per, n) - 1) / 2) * f * 1.4;
          } else {
            a = x + (i - (n - 1) / 2) * f * 2.2;
            b = y;
          }
          slots.push([a, b, font]);
        });
        const xs = slots.map((a) => a[0]),
          ys = slots.map((a) => a[1]);
        const left = min(...xs),
          top = min(...ys),
          u = max(...xs) - left,
          v = max(...ys) - top;
        const pad = (g.framePadding || 30) + f * 0.5;
        const scale = min(1, (w - 12) / (u + pad * 2), (h - 12) / (v + pad * 2));
        c.translate(
          max(0, pad - left * scale) + min(0, w - pad - (left + u) * scale),
          max(0, pad - top * scale) + min(0, h - pad - (top + v) * scale),
        );
        c.scale(scale, scale);
        if (mode === 3)
          alpha((g.frameAlpha ?? 0.6) * clamp(el / trans), () =>
            border(left - pad, top - pad, u + 2 * pad, v + 2 * pad, color(g.frameColor, col)),
          );
        slots.forEach(([a, b, fs], i) =>
          alpha(min((el - i * 0.04) / trans, (duration - el) / trans), () => {
            text(letters[i], a + sin(t + i) * power * 1.5, b + cos(t + i) * power * 1.5, fs, col, { family });
          }),
        );
        break;
      }
      case 'crayonShatter': {
        const cols = max(1, floor((w * 0.82) / (f * g.charSpacingFrac))),
          rows = ceil(n / cols);
        const phase = floor(time / g.frameHoldSec) % g.frameCount;
        const scale = min(1, (h * 0.8) / (rows * f * g.colSpacingFrac));
        at(x, y, 0, () => {
          c.scale(scale, scale);
          letters.forEach((ch, i) => {
            const k = i * 97 + phase * 7919;
            const a =
              ((i % cols) - (min(n, cols) - 1) / 2) * f * g.charSpacingFrac + S(k) * f * g.layoutJitter;
            const b =
              (floor(i / cols) - (rows - 1) / 2) * f * g.colSpacingFrac +
              sin((i % cols) * g.colRowPhase) * 8 +
              S(k + 1) * f * g.layoutJitter;
            const ink =
              R(k + 2) < g.replaceProb
                ? g.colors[floor(R(k + 8) * g.colors.length) % g.colors.length]
                : g.baseColor;
            const rotation =
              (R(k + 9) < g.rotateProb ? (S(k + 10) * g.maxRotateDeg * TAU) / 360 : 0) +
              (R(k + 11) < g.swingProb ? sin(t + i) * 0.2 * power : 0);
            at(a, b, rotation, () => {
              const offset = R(k + 3) < g.offsetProb ? g.maxOffsetPx : 0;
              crayonGlyph(ch, S(k + 4) * offset, S(k + 5) * offset, f, ink, family, g.outlineLineWidth);
              for (let j = 0; j < 5; j++) {
                const ang = TAU * R(k + 20 + j),
                  dist = f * (0.36 + 0.25 * R(k + 30 + j)),
                  size = 2 + 7 * R(k + 40 + j);
                fill(cos(ang) * dist, sin(ang) * dist, size, size, ink);
              }
            });
          });
        });
        break;
      }
      case 'verticalSubText': {
        const cc = g.charsPerCol || 5;
        alpha(0.7 + sin(time * 0.5) * 0.1, () =>
          prev.forEach((ch, i) =>
            text(ch, cx - floor(i / cc) * f * 1.6, cy + (i % cc) * f * 1.4, f, col, { family }),
          ),
        );
        break;
      }
      case 'pixelTypewriter': {
        const length = min(n, floor((dt * max(speed, 0.01)) / g.charDelay)),
          split = g.maxCharsPerSide;
        c.shadowColor = g.shadowColor;
        c.shadowOffsetX = g.shadowOffsetX;
        c.shadowOffsetY = g.shadowOffsetY;
        const opts = {
          family,
          spacing: g.letterSpacing,
          outline: g.strokeColor,
          lineWidth: g.strokeWidth,
          anchor: 'left',
          fit: w * 0.39,
        };
        text(letters.slice(0, min(length, split)).join(''), w * g.leftX, cy, f, g.fillColor, opts);
        text(letters.slice(split, length).join(''), w * g.rightX, cy, f, g.fillColor, opts);
        if ((length < n || g.showCursorWhenDone) && floor(time / g.cursorBlinkSpeed) % 2 === 0) {
          const a = (length > split ? g.rightX : g.leftX) * w;
          fill(
            a + min(w * 0.39, (length > split ? length - split : length) * f * 0.7) + 5,
            cy - f * 0.4,
            g.cursorWidth,
            f * 0.8,
            g.cursorColor,
          );
        }
        break;
      }
      case 'fallingText': {
        for (let i = 0; i < count; i++) {
          const j = i * 8,
            fs = g.minSize + R(j + 1) * (g.maxSize - g.minSize);
          const b =
            mod((60 + R(j + 2) * 120) * t * (1 + beat * 0.6) - R(j + 3) * (h + fs * 2), h + fs * 2) - fs;
          at(R(j) * w, b, S(j + 4) * 0.5 + t * S(j + 5) * 3 * power, () => {
            c.scale(cos(time * (1.5 + R(j + 6) * 3) + R(j + 7) * TAU), 1);
            text(letters[i % n], 0, 0, fs, col, { family });
          });
        }
        break;
      }
      case 'scatteredText':
      case 'formulaText':
      case 'noiseText': {
        const formula = [
          '∇·E = ρ/ε₀',
          '∇×E = −∂B/∂t',
          'S = k ln Ω',
          'Δx·Δp ≥ ℏ/2',
          'E² = p²c² + m²c⁴',
          '∮ E·dl = −dΦ/dt',
          'F(k) = ∫ f(x)e⁻²πⁱᵏˣ dx',
        ];
        const words = (g.chars || s.text).split(/\s+/);
        for (let i = 0; i < count; i++) {
          const j = i * 6,
            a = R(j + 3) * w,
            b = 20 + R(j + 4) * (h - 40);
          if (kind === 'noiseText') {
            const k = floor(t * 4);
            const glyph = '01/#%&$<>[]{}SYSTEM_NULL_ERROR';
            const noise = Array.from(
              { length: 13 },
              (_, l) => glyph[floor(R(j + l + k) * glyph.length)],
            ).join('');
            fill(a - 49, b - 9, 98, 18, g.bgColor);
            text(noise, a, b, 10, col, { family: 'mono' });
          } else if (kind === 'formulaText') {
            const full = R(j) < g.formulaRatio;
            alpha(0.72 + sin(t * 0.2 + R(i + 90) * TAU) * 0.15, () =>
              text(
                full ? formula[i % formula.length] : 'ΣΔΩΨπλαβγ'[i % 9],
                a,
                b,
                full ? 11 + R(j + 2) * 5 : 24 + R(j + 2) * 36,
                col,
                { family },
              ),
            );
          } else {
            alpha(0.25 + R(i + 80) * 0.5 + sin(time * 0.4 + R(i + 100) * TAU) * 0.1, () =>
              text(words[i % words.length], a, b, g.minSize + R(j) * (g.maxSize - g.minSize), col, {
                family,
              }),
            );
          }
        }
        break;
      }
      case 'gradientOverlay':
      case 'lightSpot':
      case 'vignette': {
        let gradient;
        if (kind === 'gradientOverlay') {
          gradient =
            g.mode === 'radial'
              ? c.createRadialGradient(x, y, 0, x, y, r)
              : c.createLinearGradient(0, 0, 0, h);
          gradient.addColorStop(0, g.colorTop);
          if (g.colorMid) gradient.addColorStop(0.5, g.colorMid);
          gradient.addColorStop(1, g.colorBottom);
        } else if (kind === 'lightSpot') {
          gradient = c.createRadialGradient(cx, cy, 0, cx, cy, g.radius * max(w, h));
          gradient.addColorStop(0, col);
          gradient.addColorStop(1, 'transparent');
        } else {
          gradient = c.createRadialGradient(x, y, (g.radius || 0.55) * r * 0.72, x, y, r);
          gradient.addColorStop(0, 'transparent');
          gradient.addColorStop(1, g.color || '#000');
          c.globalAlpha = g.alpha ?? g.intensity ?? 0.45;
        }
        fill(0, 0, w, h, gradient);
        break;
      }
      case 'colorMask':
        fill(0, 0, w, h, col);
        break;
      case 'dotScreen':
      case 'textureBackground':
      case 'halftoneBlocks':
      case 'scanlines':
      case 'checkerboard':
      case 'diagonalHatch': {
        const checks = kind === 'checkerboard',
          hatch = kind === 'diagonalHatch',
          scan = kind === 'scanlines';
        const space = g.cellSize || g.spacing || 8,
          side = space * (checks ? 2 : 1);
        const ink = color(g.color, '#fff');
        // A repeating tile avoids rebuilding tens of thousands of dot paths each frame.
        if (!tiles.has(g)) {
          const tile = document.createElement('canvas');
          tile.width = tile.height = side * 2;
          const q = tile.getContext('2d');
          q.scale(2, 2);
          q.fillStyle = ink;
          if (checks) {
            q.fillStyle = g.color1;
            q.fillRect(0, 0, side, side);
            q.fillStyle = g.color2;
            q.fillRect(0, 0, space, space);
            q.fillRect(space, space, space, space);
          } else if (scan || hatch) q.fillRect(0, 0, side, lw);
          else {
            q.beginPath();
            q.arc(space / 2, space / 2, g.dotRadius || g.dotSize / 2 || g.size / 2 || 1, 0, TAU);
            q.fill();
          }
          tiles.set(g, tile);
        }
        const tile = c.createPattern(tiles.get(g), 'repeat');
        tile.setTransform(new DOMMatrix().rotate(hatch ? -45 : g.angle || 0).scale(0.5));
        if (!g.alpha) c.globalAlpha = 0.12;
        if (kind === 'halftoneBlocks') {
          for (let i = 0; i < 7; i++) fill(R(i) * w, R(20 + i) * h, w * 0.23, h * 0.24, tile);
        } else fill(0, 0, w, h, tile);
        break;
      }
      case 'pinkStripes':
        at(x, y, (g.angle * TAU) / 360, () => {
          for (
            let a = -r - g.stripeWidth * 2 + mod(t * g.speed * g.stripeWidth, 2 * g.stripeWidth);
            a < r;
            a += 2 * g.stripeWidth
          )
            fill(a, -r, g.stripeWidth, 2 * r, g.pinkColor);
        });
        break;
      case 'pinkGrid': {
        fill(0, 0, w, h, col);
        const offset = mod(t * g.speed * power, g.cellSize);
        for (let a = offset; a < w; a += g.cellSize) fill(a, 0, lw, h, g.lineColor);
        for (let b = offset; b < h; b += g.cellSize) fill(0, b, w, lw, g.lineColor);
        break;
      }
      case 'backgroundBlocks': {
        for (let i = 0; i < count; i++) {
          const a = R(i * 4) * w,
            b = R(i * 4 + 1) * h;
          fill(
            a,
            b,
            (R(i * 4 + 2) * 0.26 + 0.08) * w,
            (R(i * 4 + 3) * 0.3 + 0.1) * h,
            [p.primary, p.secondary, p.accent][i % 3],
          );
        }
        break;
      }
      case 'triangleGrid': {
        const step = w / g.cols,
          dy = step * Math.sqrt(0.75);
        for (let i = 0; i * dy < h; i++)
          for (let j = -1; j <= g.cols; j++) {
            const a = step * (j + (i % 2) / 2),
              b = i * dy;
            path(
              [
                [a, b],
                [a + step, b],
                [a + step * 0.5, b + dy],
                [a, b],
              ],
              col,
              0.8,
            );
          }
        break;
      }
      case 'concentricCircles': {
        for (let i = 1; i <= count; i++) circle(cx, cy, (g.maxRadius * i) / count, col, g.strokeWidth);
        break;
      }
      case 'diagonalStructure': {
        for (let a = -h; a < w; a += g.step) {
          segment(a, 0, a + h, h, col, 2);
          segment(w - a, 0, w - a - h, h, col, 1);
        }
        break;
      }
      case 'diagonalSplit': {
        const theta = g.initRotation + t * g.rotSpeed,
          angle = g.baseHalfAngle + sin(t * 0.7) * g.angleVariation;
        at(x, y, theta, () => {
          path(
            [
              [0, 0],
              [2 * r * cos(angle), 2 * r * sin(angle)],
              [2 * r * cos(angle), -2 * r * sin(angle)],
            ],
            col,
            1,
            true,
          );
          c.globalAlpha = 1;
          circle(0, 0, g.centerSize / 2, color(g.centerColor));
        });
        break;
      }
      case 'burstLines': {
        for (let i = 0; i < g.rayCount; i++) {
          const a = (TAU * i) / g.rayCount + t * g.rotSpeed;
          segment(
            cx + cos(a) * m * (g.innerRadius ?? 0.08),
            cy + sin(a) * m * (g.innerRadius ?? 0.08),
            cx + cos(a) * m * (g.outerRadius ?? 0.65),
            cy + sin(a) * m * (g.outerRadius ?? 0.65),
            col,
            lw,
          );
        }
        break;
      }
      case 'centeredSquares': {
        const pulse = 1 + sin(t * 1.8) * 0.03 * power;
        [g.outerSize, g.midSize, g.innerSize].forEach((size, i) =>
          at(x, y, t * [0.04, -0.06, 0.09][i], () => {
            const u = size * pulse;
            if (i === 0) border(-u / 2, -u / 2, u, u, color(g.borderColor), 3);
            else fill(-u / 2, -u / 2, u, u, color(i === 1 ? g.midColor : g.innerColor));
          }),
        );
        break;
      }
      case 'balancingCircles': {
        for (let i = 0; i < count; i++) {
          const a = t * (0.4 + R(i) * 0.4) + (i * TAU) / count,
            rad = m * (0.16 + 0.18 * R(i + 2));
          c.shadowColor = g.blueColor;
          c.shadowBlur = 18 * g.glowAlpha;
          circle(
            x + cos(a) * rad,
            y + sin(a) * rad * (1 + beat * 0.2 * power),
            m * (0.012 + 0.035 * R(10 + i)),
            i % 2 ? g.whiteColor : g.blueColor,
          );
        }
        break;
      }
      case 'compositionGuides': {
        if (g.guides.includes('thirds')) {
          for (const u of [1 / 3, 2 / 3]) {
            segment(w * u, 0, w * u, h, col, lw);
            segment(0, h * u, w, h * u, col, lw);
          }
        } else {
          const points = [];
          for (let j = 0; j < 240; j++) {
            const a = j * 0.08,
              rad = 0.003 * m * exp(0.30635 * a),
              angle = a + t * g.rotSpeed * power;
            points.push([x + cos(angle) * rad, y + sin(angle) * rad]);
          }
          path(points, col, lw);
        }
        break;
      }
      case 'perspectiveGrid': {
        for (let i = -15; i <= 15; i++) segment(x + (i * w) / 32, y, x + (i * w) / 8, h, col, lw);
        for (let i = 0; i < 15; i++) {
          const b = y + y * mod(i / 15 + t * g.scrollSpeed * power, 1) ** 2;
          segment(0, b, w, b, col, lw);
        }
        break;
      }
      case 'screenBorder': {
        const a = g.margin || 20;
        border(a, a, w - a * 2, h - a * 2, col, lw);
        if (g.gap) border(a + g.gap, a + g.gap, w - 2 * (a + g.gap), h - 2 * (a + g.gap), col, lw * 0.6);
        for (const b of [a, h - a])
          for (let j = 0; j < g.edgeStarCount; j++)
            text('✦', a + ((j + 0.5) * (w - a * 2)) / g.edgeStarCount, b, 2 * g.starSize, col);
        for (const b of [a, w - a])
          for (let j = 0; j < g.edgeStarCountV; j++)
            text('✦', b, a + ((j + 0.5) * (h - a * 2)) / g.edgeStarCountV, 2 * g.starSize, col);
        break;
      }
      case 'flowingLines': {
        for (let i = 0; i < count; i++) {
          const points = [];
          for (let a = 0; a <= w; a += 6)
            points.push([
              a,
              (h * (i + 1)) / (count + 1) + g.amplitude * sin((a / w) * TAU + i + t * g.speed * TAU) * power,
            ]);
          path(points, col, g.strokeWidth);
        }
        break;
      }
      case 'radialRectangles': {
        for (let j = count; j > 0; j--) {
          const a = mod(j / count + t * g.growSpeed * power, 1),
            u = a * w,
            v = a * h;
          at(cx, cy, t * g.rotSpeed * power + j * 0.08, () => {
            c.shadowColor = g.edgeColor;
            c.shadowBlur = g.edgeBlur;
            border(-u / 2, -v / 2, u, v, g.baseColor, 7);
            border(-u / 2, -v / 2, u, v, g.edgeColor, 1);
          });
        }
        break;
      }
      case 'scatteredShapes': {
        if (!g.alpha) c.globalAlpha = 0.35;
        for (let i = 0; i < (g.count || 35); i++) {
          const k = i * 6,
            u = (g.minSize || 1) + R(k) * ((g.maxSize || 7) - (g.minSize || 1));
          const a = R(k + 1) * w + sin(t * (g.speed || 0.25) + i) * 12 * power,
            b = R(k + 2) * h + cos(t * 0.4 + i) * 9 * power;
          if (g.shape === 'circle' || g.shapes?.includes('circle') || R(k + 3) < 0.5) circle(a, b, u, col);
          else at(a, b, R(k + 4) * TAU + t * 0.2, () => fill(-u, -u, u * 2, u * 2, col));
        }
        break;
      }
      case 'webLines': {
        c.shadowColor = g.glowColor;
        c.shadowBlur = 3;
        const fx = g.focalX * w,
          fy = g.focalY * h;
        for (let i = 0; i < count; i++) {
          const k = i * 6,
            a = R(k) * TAU;
          const ox = fx + S(k + 2) * g.spread * w,
            oy = fy + S(k + 3) * g.spread * h;
          const ax = ox + sin(t * 0.3 + i) * 5 * power,
            ay = oy + cos(t * 0.5 + i) * 6 * power;
          alpha(0.18 + R(k + 1) * 0.6, () =>
            path(
              [
                [fx + cos(a) * 2 * r, fy + sin(a) * 2 * r],
                [ax, ay],
                [fx + cos(a + 2.7) * r * 2, fy + sin(a + 2.7) * r * 2],
              ],
              col,
              0.45 + R(k + 4),
            ),
          );
        }
        break;
      }
      case 'planet': {
        const rad = g.radius,
          ax = x - rad * 0.35,
          ay = y - rad * 0.35;
        const surface = c.createRadialGradient(ax, ay, g.coreRadius, ax, ay, rad);
        surface.addColorStop(0, 'white');
        surface.addColorStop(0.5, col + 'cc');
        surface.addColorStop(1, 'black');
        circle(x, y, rad, surface);
        alpha(0.65, () =>
          at(x, y, -0.22, () => border(-rad * 1.5, -rad * 0.17, rad * 3, rad * 0.34, col, 2)),
        );
        break;
      }
      case 'edgeClouds': {
        c.shadowColor = g.shadowColor;
        c.shadowOffsetX = g.shadowOffsetX;
        c.shadowOffsetY = g.shadowOffsetY;
        for (let j = 0; j < g.cloudCount; j++) {
          const b = j % 2 ? h : 0,
            a = ((j + 0.5) * w) / g.cloudCount;
          const len = g.minCircles + floor(R(j) * (g.maxCircles - g.minCircles));
          for (let i = 0; i < len; i++) {
            const k = j * 20 + i;
            circle(
              a + (i - len / 2) * g.baseRadius * 0.54,
              b + sin(t * 0.3 + k) * 12 * power,
              g.baseRadius * (0.55 + R(k) * 0.6),
              col,
            );
          }
        }
        break;
      }
      case 'pulsingCircle': {
        const k = sin(t * g.animSpeed * TAU) * power;
        const rad = g.radius * (1 + g.radiusPulseAmount * k);
        alpha(g.outerStrokeAlpha, () =>
          circle(cx, cy, rad + g.strokeWidth, g.outerStrokeColor, g.outerStrokeWidth),
        );
        alpha(g.strokeAlpha, () =>
          circle(cx, cy, rad, g.strokeColor, max(0.1, g.strokeWidth * (1 + k * g.strokePulseAmount))),
        );
        break;
      }
      case 'scalloppedBorder': {
        const rad = g.circleRadius;
        for (let i = 0; i < w + rad; i += rad * 1.55)
          for (const b of [0, h])
            circle(i, b + sin(i + t * g.animSpeed * TAU) * g.moveAmount * power, rad, col);
        for (let i = 0; i < h + rad; i += rad * 1.55)
          for (const a of [0, w])
            circle(a + sin(i + t * g.animSpeed * TAU) * g.moveAmount * power, i, rad, col);
        break;
      }
      case 'hudCorners':
        corners(g.margin, g.margin, w - 2 * g.margin, h - 2 * g.margin, g.armLength, col, lw);
        break;
      case 'hudStatusText': {
        text(g.centerText, x, 30, f, color(g.textColor), { family: 'mono' });
        text(g.rightText, w - 34, 30, f, color(g.alertColor), { family: 'mono', anchor: 'right' });
        text('REC  ' + time.toFixed(2), 34, 30, f, color(g.alertColor), { family: 'mono', anchor: 'left' });
        break;
      }
      case 'motionBrackets': {
        const targets = s.targets || [];
        for (const [i, q] of targets.entries()) {
          const { x: a, y: b, width: u, height: v } = q;
          corners(a, b, u, v, min(u, v) * (g.style === 'high' ? 0.28 : 0.2), col, lw);
          if (g.showNodes) circle(a, b, 4, color(g.nodeColor));
          if (g.showConnections && i > 0) {
            const prev = targets[i - 1];
            if (Math.hypot(prev.x - a, prev.y - b) < g.connMaxDist)
              segment(prev.x, prev.y, a, b, color(g.connColor), 1);
          }
          if (g.style === 'high' && i === 1) {
            segment(a + u / 2 - 8, b + v / 2, a + u / 2 + 8, b + v / 2, col);
            segment(a + u / 2, b + v / 2 - 8, a + u / 2, b + v / 2 + 8, col);
          }
        }
        break;
      }
      case 'hudInfoPanel': {
        const target = s.targets?.[0];
        if (!target) break;
        const u = g.panelWidth,
          v = g.panelHeight,
          a = w - u - 30,
          b = 70;
        const primary = color(g.primaryColor);
        border(a, b, u, v, primary);
        for (let i = 10; i < u; i += 20) segment(a + i, b + 40, a + i, b + 180, g.gridColor);
        for (let i = 0; i <= 140; i += 20) segment(a + 10, b + i + 40, a + u - 10, b + i + 40, g.gridColor);
        text(
          'T-' + floor(target.x + target.width / 2) + floor(target.y + target.height / 2),
          a + u / 2,
          b + 20,
          15,
          color(g.alertColor),
          { family: 'mono' },
        );
        for (let i = 0; i < 10; i++)
          fill(a + 12, b + 200 + i * 20, (u - 24) * R(i), 7, i % 3 ? primary : color(g.alertColor));
        break;
      }
      case 'desktopIcon': {
        const a = g.x + g.size / 2,
          b = g.y + g.size / 2;
        fill(g.x + 9, g.y + 6, g.size - 18, g.size - 12, '#fff');
        border(g.x + 9, g.y + 6, g.size - 18, g.size - 12, p.primary, 3);
        text(g.iconType === 'paint' ? '✿' : '≡', a, b, g.size * 0.48, p.primary);
        text(g.label, a, b + g.size * 0.65, 12, g.labelColor);
        break;
      }
      case 'pixelWindow': {
        const u = g.width,
          v = g.height,
          a = cx - u * g.anchorX,
          b = cy - v * g.anchorY;
        fill(a, b, u, v, g.bgColor);
        border(a, b, u, v, g.borderColor, g.borderWidth);
        fill(a, b, u, g.titleBarHeight, g.titleBgColor);
        text(g.title, a + 9, b + g.titleBarHeight / 2, 13, g.titleColor, { anchor: 'left', fit: u - 38 });
        text('×', a + u - 13, b + g.titleBarHeight / 2, 20, g.titleColor);
        if (g.icon)
          text(
            { heart: '♥', star: '★', music: '♫', mail: '✉' }[g.icon] || '✿',
            cx,
            cy + 10,
            g.iconSize || 40,
            g.iconColor || p.primary,
          );
        if (g.content) {
          const lines = g.content.split('\n');
          lines.forEach((str, i) =>
            text(str, cx, cy + 14 + (i - (lines.length - 1) / 2) * 22, 16, g.contentColor, { fit: u - 30 }),
          );
        }
        break;
      }
      case 'dataMonitors': {
        for (let i = 0; i < count; i++) {
          const a = R(i * 5) * w * 0.76,
            b = R(i * 5 + 1) * h * 0.78,
            u = w * 0.19,
            v = h * 0.13;
          fill(a, b, u, v, g.fillColor);
          border(a, b, u, v, g.borderColor);
          const points = [];
          for (let j = 0; j < 32; j++)
            points.push([
              a + (j * u) / 32,
              b + v * 0.5 + sin(t * 2 + j * 0.65 + i) * v * 0.33 * R(i * 34 + j),
            ]);
          path(points, g.dataColor);
          text('SYS_' + i, a + 4, b + 8, 9, g.dataColor, { family: 'mono', anchor: 'left' });
        }
        break;
      }
      case 'glitchBars': {
        const phase = floor(t * 7);
        if (R(phase) < 0.62) break;
        for (let i = 0; i < 6; i++) {
          const k = phase * 53 + i * 4;
          fill(R(k) * w, R(k + 1) * h, w * R(k + 2) * 0.4, 2 + R(k + 3) * 10, col);
        }
        break;
      }
      case 'filmGrain': {
        if (!tiles.has(g)) {
          const canvas = document.createElement('canvas');
          canvas.width = canvas.height = 128;
          const q = canvas.getContext('2d'),
            im = q.createImageData(128, 128);
          for (let i = 0; i < im.data.length; i += 4) {
            im.data[i] = im.data[i + 1] = im.data[i + 2] = R(i) * 255;
            im.data[i + 3] = 255;
          }
          q.putImageData(im, 0, 0);
          tiles.set(g, canvas);
        }
        fill(0, 0, w, h, c.createPattern(tiles.get(g), 'repeat'));
        break;
      }
      case 'chromaticAberration': {
        const strength = min(
          0.12,
          ((g.offset ?? g.amount ?? 3) * power * (0.6 + sin(t * (g.flickerSpeed || 4) * TAU) * 0.4)) / 255,
        );
        alpha(strength, () => fill(0, 0, w, h, 'red'));
        alpha(strength * 0.72, () => fill(0, 0, w, h, 'blue'));
        break;
      }
      case 'victimOutline': {
        at(x, y, -0.5, () => {
          const u = (g.scale * m) / 620;
          c.scale(u, u);
          c.lineJoin = 'round';
          circle(0, -132, 36, col, lw);
          path(
            [
              [-23, -96],
              [-55, -85],
              [-130, -22],
              [-104, -4],
              [-50, -48],
              [-37, 24],
              [-93, 145],
              [-58, 151],
              [0, 60],
              [70, 156],
              [103, 148],
              [40, 21],
              [52, -40],
              [127, 18],
              [147, -9],
              [58, -81],
              [22, -96],
              [-23, -96],
            ],
            col,
            lw,
          );
        });
        break;
      }
      case 'bloodSplatter': {
        for (let j = 0; j < count; j++) {
          const a = w * R(j + g.seed),
            b = h * R(j + g.seed + 10);
          const radius = m * g.size * (0.018 + R(j) * 0.045);
          circle(a, b, radius, col);
          for (let i = 0; i < 38; i++) {
            const k = j * 162 + i * 4,
              angle = TAU * R(k),
              dist = radius * (0.7 + R(k + 1) * 2.2);
            circle(a + cos(angle) * dist, b + sin(angle) * dist, radius * R(k + 2) * 0.22, col);
          }
        }
        break;
      }
      case 'crimeTape': {
        const travel = mod(t * g.speed, 260);
        for (let i = 0; i < count; i++) {
          at(x + (i % 2 ? -travel : travel), (h * (i + 1)) / (count + 1), S(i) * g.angleRange, () => {
            const u = r * 2.7;
            fill(-u / 2, -g.tapeWidth / 2, u, g.tapeWidth, g.tapeColor);
            for (let j = -floor(u / 520); j <= floor(u / 520); j++)
              text(g.text, j * 260, 0, g.tapeWidth * 0.45, g.textColor, { family: 'mono', fit: 236 });
          });
        }
        break;
      }
      default:
        throw Error('Unknown effect ' + kind);
    }
    c.restore();
  }
  c.restore();
}
