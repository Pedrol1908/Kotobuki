'use strict';
// Ports of AutoMixTransitionPlanner, the signal/overlap scorers and envelopes.
// Times are in content seconds. A plan's duration is at normal playback speed.
const mixPlan = (() => {
  const clip = (v) => Math.min(1, Math.max(0, v));
  const smooth = (x) => {
    const p = clip(x);
    return p * p * (3 - 2 * p);
  };
  const content = (seconds, a, b, p = 1) => seconds * (a * p + (b - a) * (p ** 3 - p ** 4 / 2));
  function progress(t, seconds, a, b) {
    if (t >= content(seconds, a, b)) return 1;
    if (t <= 0) return 0;
    let l = 0,
      r = 1;
    for (let n = 0; n < 18; n++) {
      const m = (l + r) / 2;
      if (content(seconds, a, b, m) < t) l = m;
      else r = m;
    }
    return (l + r) / 2;
  }
  function gains(p, curve) {
    const s = curve === 'linear' ? clip(p) : smooth(p);
    return curve === 'equalPower' ? [Math.cos((s * Math.PI) / 2), Math.sin((s * Math.PI) / 2)] : [1 - s, s];
  }
  function adjustments(p) {
    const bass = smooth((p - 0.24) / 0.52),
      exit = smooth((p - 0.5) / 0.5),
      entry = smooth(p / 0.48);
    return [
      [-12 * bass, -3.5 * exit, -1.5 * exit],
      [-12 * (1 - bass), -2.5 * (1 - entry), -(1 - entry)],
    ];
  }
  function mean(track, start, duration) {
    const n = Math.round(duration * 10);
    let sum = 0;
    for (let i = 0; i <= n; i++) sum += track.energy[Math.round(50 * (start + (i * duration) / n))] || 0;
    return sum / (n + 1);
  }
  function times(t) {
    const result = [];
    for (const time of [...t.beats, ...t.downbeats].filter(Number.isFinite).sort((x, y) => x - y)) {
      if (!result.length || time - result.at(-1).time >= 0.08) result.push({ time, index: result.length });
    }
    return result;
  }
  function metrics(track, { time: t, index }, outgoing, skip) {
    const rem = index % 16,
      phrase = Math.min(rem, 16 - rem) / 8;
    let novelty = 0;
    for (let k = -8; k <= 8; k++)
      novelty = Math.max(novelty, track.novelty[Math.max(0, Math.round(50 * (t + k / 10)))] || 0);
    const opening = mean(track, t, 1.5);
    const boundary = clip(0.75 * novelty + 0.25 * Math.abs(opening - mean(track, Math.max(t - 1.5, 0), 1.5)));
    const contour = clip(
      outgoing ? mean(track, t, 2) - mean(track, Math.max(t - 2, 0), 2) : opening - mean(track, t + 2, 1.5),
    );
    const threshold = outgoing ? 0.12 : 0.2;
    const quiet = outgoing || skip ? clip(1 - opening / threshold) : 0;
    return 0.04 * phrase + 0.095 * (1 - boundary) + 0.065 * contour + quiet * (outgoing ? 0.05 : 0.09);
  }
  function overlap(a, b, x, y, samples, refA, refB) {
    let penalty = 0;
    for (const { p, dx, dy, g, h } of samples) {
      const i = Math.round((x + dx) * 50),
        j = Math.round((y + dy) * 50);
      const ea = a.energy[i] || 0,
        eb = b.energy[j] || 0;
      const la = a.low[i] || 0,
        lb = b.low[j] || 0,
        ma = a.mid[i] || 0,
        mb = b.mid[j] || 0;
      const shared = Math.min(g, h);
      penalty +=
        0.36 * clip(Math.abs(ea * g + eb * h - (refA + (refB - refA) * p))) +
        0.22 * Math.min(la * g, lb * h) +
        0.17 * Math.min(Math.max(ma - 0.3, 0) * ea * g, Math.max(mb - 0.3, 0) * eb * h) +
        0.1 *
          shared *
          (Math.abs(la - lb) + Math.abs(ma - mb) + Math.abs((a.high[i] || 0) - (b.high[j] || 0))) +
        0.15 * shared * clip(Math.abs((a.db[i] ?? -120) - (b.db[j] ?? -120)) / 18);
    }
    return Math.min(penalty / samples.length, 1);
  }
  function smart(c, lenA, lenB, a, b) {
    if (!a?.beats.length || !b?.beats.length || ![a.bpm, b.bpm].every((v) => Number.isFinite(v) && v > 0))
      return null;
    const confidence = Math.min(a.confidence, b.confidence);
    if (!(confidence >= c.mixConfidence)) return null;
    const bpm = [b.bpm / 2, b.bpm, b.bpm * 2].reduce((x, y) =>
      Math.abs(y - a.bpm) < Math.abs(x - a.bpm) ? y : x,
    );
    const ratio = a.bpm / bpm,
      match = c.mixTempo && Math.abs(ratio - 1) * 100 <= c.mixMaxTempo;
    const rate = (r) => (match ? Math.min(1.08, Math.max(0.92, r)) : 1);
    const outRate = rate(1 / ratio),
      inRate = rate(ratio);
    const end = Math.max(1, lenA - (c.mixTail * 4 * 60) / a.bpm);
    const requested = c.mixBars * 2 * (60 / a.bpm + 60 / bpm);
    const seconds = Math.min(
      Math.max(3, requested),
      ((end - 0.5) * 2) / (1 + outRate),
      ((lenB - 0.5) * 2) / (1 + inRate),
      32,
    );
    const target = end - content(seconds, 1, outRate);
    const inDuration = content(seconds, inRate, 1);
    const latest = Math.min(lenB * 0.25, 48, lenB - inDuration - 0.25);
    if (seconds < 1 || target <= 0 || latest < 0) return null;
    const earliest = Math.max(lenA * 0.52, target - Math.max(seconds * 2, 24), 0);
    const valid = times(a).filter((q) => q.time <= target + 0.08);
    let outgoing = valid.filter((q) => q.time >= earliest);
    if (!outgoing.length) outgoing = valid.slice(-48);
    const incoming = times(b).filter((q) => q.time >= 0 && q.time <= latest + 0.08);
    if (!incoming.length) incoming.push({ time: 0, index: 0 });
    const samples = Array.from({ length: 17 }, (_, i) => {
      const p = i / 16,
        [g, h] = gains(p, 'equalPower');
      return { p, g, h, dx: content(seconds, 1, outRate, p), dy: content(seconds, inRate, 1, p) };
    });
    for (const q of incoming) {
      q.cost = metrics(b, q, false, c.mixQuiet);
      q.ref = mean(b, q.time + Math.max(inDuration - 1, 0), 1);
    }
    let best = null;
    for (const q of outgoing) {
      const x = q.time,
        ref = mean(a, x, 1);
      const cost =
        metrics(a, q, true, c.mixQuiet) +
        0.25 * clip(Math.abs(x - target) / Math.max(seconds * 1.75, 12)) +
        0.04 * clip(Math.abs(inRate - 1) / 0.08);
      for (const r of incoming) {
        if (best && cost + r.cost >= best.score) continue;
        const score = cost + r.cost + 0.17 * overlap(a, b, x, r.time, samples, ref, r.ref);
        if (!best || score < best.score) best = { start: x, at: r.time, score };
      }
    }
    return best && { kind: 'smart', ...best, seconds, inRate, outRate, curve: c.mixCurve, confidence };
  }
  function make(c, lenA, lenB, a, b) {
    if (c.mix === 'off' || !(lenA > 1 && lenB > 1) || !Number.isFinite(lenA + lenB)) return null;
    const fixed = c.mix === 'fixed';
    if (!fixed) {
      const plan = smart(c, lenA, lenB, a, b);
      if (plan || c.mixFallback === 'normal') return plan;
    }
    const end = fixed ? lenA : Math.max(1, lenA - 2 * c.mixTail);
    const requested = !fixed && c.mixFallback === 'shortCrossfade' ? 3 : c.fade;
    const seconds = Math.min(Math.max(1, requested), end, Math.max(1, lenB - 1));
    return {
      kind: fixed ? 'fixed' : 'fallback',
      start: end - seconds,
      at: 0,
      seconds,
      inRate: 1,
      outRate: 1,
      curve: c.mixCurve,
    };
  }
  return { make, smooth, content, progress, gains, adjustments };
})();
