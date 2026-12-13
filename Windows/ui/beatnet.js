'use strict';
// Web Audio supplies resampled PCM. Only one segment at a time is sent to
// the session's loopback Rust server. Keep summaries in memory, never PCM.
const beatNet = (() => {
  const rate = 22050,
    size = 32 * rate,
    limit = 160 * 1024 * 1024;
  const cache = new Map(),
    fields = ['energy', 'db', 'low', 'mid', 'high', 'novelty', 'beat', 'down'];
  const key = (track, src) =>
    JSON.stringify([track.id, track.provider, track.dt, src.level, !!src.trial, src.url.split('?')[0]]);
  const lookup = (track, src) => (track && src ? cache.get(key(track, src)) : null);
  async function bytes(url, signal) {
    if (!/^(file\/|asset\/|stream\?)/.test(url)) throw Error('无效的音源');
    const response = await fetch(url, { signal });
    if (!response.ok) throw Error('无法读取音频');
    const reader = response.body.getReader();
    const chunks = [];
    let total = 0;
    try {
      if (+response.headers.get('Content-Length') > limit) throw Error('音频文件超过分析上限');
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > limit) throw Error('音频文件超过分析上限');
        chunks.push(value);
      }
      const result = new Uint8Array(total);
      let offset = 0;
      for (const part of chunks) {
        result.set(part, offset);
        offset += part.length;
      }
      return result.buffer;
    } finally {
      await reader.cancel().catch(() => {});
    }
  }
  function timeline(t) {
    const { energy, beat, down } = t;
    const onset = (t.onset = new Float32Array(energy.length));
    const triggers = (t.triggers = new Float32Array(energy.length));
    for (let i = 1; i < energy.length; i++) {
      if (i % 1600 === 0) continue;
      const start = i - Math.min(10, i % 1600);
      let baseline = 0;
      for (let j = start; j < i; j++) baseline += energy[j];
      onset[i] = Math.sqrt(
        Math.max(energy[i] - energy[i - 1], 0) * Math.max(energy[i] - baseline / (i - start), 0),
      );
    }
    const sorted = onset.slice().sort();
    const scale = Math.max(sorted[Math.floor((sorted.length - 1) * 0.985)], sorted.at(-1) * 0.12);
    if (!scale) return;
    for (let i = 0; i < onset.length; i++) onset[i] = mixPlan.smooth(onset[i] / scale);
    let last = -11,
      score = 0;
    for (let i = 1; i < onset.length - 1; i++) {
      const v = onset[i];
      if (v < 0.4 || v < onset[i - 1] || v < onset[i + 1] || (v === onset[i - 1] && v === onset[i + 1]))
        continue;
      const accent = Math.max(down[i - 1], down[i], down[i + 1]);
      const model = Math.max(accent, beat[i - 1], beat[i], beat[i + 1]);
      if (model < 0.4) continue;
      if (i - last < 11) {
        if (v * model <= score) continue;
        triggers[last] = 0;
      }
      last = i;
      score = v * model;
      triggers[i] = accent >= 0.6 ? 1 : 0.88;
    }
  }
  function pulse(t, seconds) {
    if (!t || !Number.isFinite(seconds)) return 0;
    const frame = seconds * 50;
    let max = 0;
    for (let i = Math.floor(frame); i >= 0 && i >= frame - 16; i--) {
      if (!t.triggers[i]) continue;
      const age = (frame - i) / 50;
      const envelope =
        age < 0.055 ? mixPlan.smooth(age / 0.055) : Math.max(0, 1 - (age - 0.055) / 0.265) ** 1.55;
      max = Math.max(max, t.triggers[i] * envelope);
    }
    return max;
  }
  async function analyze(track, src, signal, notify = () => {}) {
    signal.throwIfAborted();
    const id = key(track, src);
    if (cache.has(id)) return cache.get(id);
    if (src.trial || dur(track) > 1800)
      throw Error(src.trial ? '试听片段无法分析整首歌曲' : '音频时长超过分析上限');
    const offline = new OfflineAudioContext(1, 1, rate);
    const audioData = await bytes(src.url, signal);
    signal.throwIfAborted();
    const buffer = await offline.decodeAudioData(audioData);
    signal.throwIfAborted();
    if (buffer.sampleRate !== rate || !buffer.length || buffer.duration > 1800)
      throw Error('无法读取此音频的采样数据');
    const frames = Math.ceil(buffer.length / 441);
    const t = {
      duration: buffer.duration,
      beats: [],
      downbeats: [],
      segments: Math.ceil(buffer.length / size),
      stats: { max: 0, mean: 0, count: 0, nonzero: 0, zero: 0 },
    };
    for (const f of fields) t[f] = new Float32Array(frames);
    let weight = 0,
      bpm = 0,
      confidence = 0;
    for (let n = 0; n < t.segments; n++) {
      signal.throwIfAborted();
      notify(n + 1, t.segments);
      const start = n * size;
      const mono = new Float32Array(Math.min(buffer.length - start, size));
      for (let ch = 0; ch < buffer.numberOfChannels; ch++) {
        const data = buffer.getChannelData(ch);
        for (let i = 0; i < mono.length; i++) mono[i] += data[i + start] / buffer.numberOfChannels;
      }
      const response = await fetch('beatnet', {
        method: 'POST',
        body: mono,
        headers: { 'X-Kotobuki': '1' },
        signal,
      });
      if (!response.ok) throw Error('BeatNet 分析失败');
      const result = await response.json();
      const seconds = mono.length / rate;
      for (const field of fields) t[field].set(result[field].slice(0, frames - n * 1600), n * 1600);
      for (const field of ['beats', 'downbeats']) {
        for (const at of result[field]) if (at < seconds) t[field].push(n * 32 + at);
      }
      const w = seconds * (0.25 + 0.75 * result.confidence);
      weight += w;
      bpm += result.bpm * w;
      confidence += result.confidence * seconds;
      t.stats.max = Math.max(t.stats.max, result.stats.max);
      t.stats.mean += result.stats.mean / t.segments;
      for (const field of ['count', 'nonzero', 'zero']) t.stats[field] += Number(result.stats[field]);
    }
    t.bpm = bpm / weight;
    t.confidence = confidence / t.duration;
    timeline(t);
    signal.throwIfAborted();
    cache.set(id, t);
    while (cache.size > 6) cache.delete(cache.keys().next().value);
    return t;
  }
  return { lookup, analyze, pulse, timeline, clear: () => cache.clear() };
})();
