'use strict';
// Local timed text and NetEase's separate YRC / LRC vocal assignments.
const timedText = (() => {
  const attr = (n, k) => Array.from(n.attributes).find((a) => a.localName === k)?.value;
  const all = (n, k) => Array.from(n.getElementsByTagNameNS('*', k));
  const role = (n) => attr(n, 'role') || '';
  function time(s) {
    if (!s) return NaN;
    if (/^\d+(\.\d+)?ms$/.test(s)) return parseFloat(s);
    if (/^\d+(\.\d+)?s$/.test(s)) return Math.round(parseFloat(s) * 1000);
    if (!/^(?:\d+:){0,2}\d+(?:\.\d+)?$/.test(s)) return NaN;
    return Math.round(1000 * s.split(':').reduce((val, x) => val * 60 + Number(x), 0));
  }
  function line(node, defaultAt, defaultEnd) {
    const words = [];
    let text = '',
      translation = '',
      roma = '',
      background;
    const at = time(attr(node, 'begin')),
      end = time(attr(node, 'end'));
    for (const child of node.childNodes) {
      if (child.nodeType === 3 || child.nodeType === 4) {
        if (child.textContent.trim() || !child.textContent.includes('\n')) {
          text += child.textContent;
          if (words.length) words.at(-1).text += child.textContent;
        }
        continue;
      }
      if (child.nodeType !== 1) continue;
      const raw = child.textContent;
      switch (role(child)) {
        case 'x-translation':
          translation ||= raw.trim();
          break;
        case 'x-roman':
          roma ||= raw.trim();
          break;
        case 'x-bg':
          if (node.localName === 'p') background = line(child, at, end);
          break;
        default: {
          const start = time(attr(child, 'begin')),
            stop = time(attr(child, 'end'));
          if (Number.isFinite(start) && Number.isFinite(stop) && stop >= start && raw)
            words.push({ at: start, len: Math.max(1, stop - start), text: raw });
          text += child.localName === 'br' ? '\n' : raw;
        }
      }
    }
    text = text.trim();
    const start = Number.isFinite(at) ? at : (words[0]?.at ?? defaultAt);
    const stop = Number.isFinite(end) ? end : words.length ? words.at(-1).at + words.at(-1).len : defaultEnd;
    if (!text || !Number.isFinite(start) || !Number.isFinite(stop) || stop < start) return;
    const len = Math.max(10, stop - start, ...words.map((w) => w.at + w.len - start));
    return { at: start, len, text, translation, roma, background, words, timed: !!words.length };
  }
  function parse(source) {
    if (/<!DOCTYPE|<!ENTITY/i.test(source)) return [];
    const doc = new DOMParser().parseFromString(source, 'application/xml');
    if (doc.documentElement.localName !== 'tt' || all(doc, 'parsererror').length) return [];
    const people = all(doc, 'agent')
      .filter((n) => attr(n, 'type') !== 'group')
      .map((n) => attr(n, 'id'))
      .filter(Boolean);
    const aux = new Map();
    for (const [tag, key] of [
      ['translation', 'translation'],
      ['transliteration', 'roma'],
    ]) {
      for (const container of all(doc, tag))
        for (const n of all(container, 'text')) {
          const id = attr(n, 'for');
          if (!id) continue;
          const item = aux.get(id) || {};
          const lang = attr(n, 'lang') || attr(container, 'lang') || '';
          if (!item[key] || /^zh(-hans)?$/i.test(lang)) item[key] = n.textContent.trim();
          aux.set(id, item);
        }
    }
    const lines = [];
    for (const p of all(doc, 'p')) {
      const l = line(p);
      if (!l) continue;
      const extra = aux.get(attr(p, 'key'));
      l.translation ||= extra?.translation;
      l.roma ||= extra?.roma;
      l.flipped = people.indexOf(attr(p, 'agent')) > 0;
      lines.push(l);
    }
    return lines.sort((a, b) => a.at - b.at);
  }
  const metadata =
    /^(词|曲|作词|作曲|编曲|制作人?|监制|出品|演唱|歌手|和声编写|混音|录音|母带|吉他|贝斯|鼓|键盘|lyricist|lyrics|composer|arranger|producer|music|vocal|mixed by|written by)$/i;
  const group = /^(合|合唱|合声|和声|众|全员|二人|俩|all|both|together|chorus|ensemble|group)$/i;
  function singer(text) {
    const m = text.match(/^(?:【([^】]{1,24})】|([^:：]{1,24})[:：])\s*(.*)$/);
    if (!m) return;
    const name = (m[1] || m[2]).trim().toLowerCase();
    if (!name || metadata.test(name)) return;
    return { name, text: m[3], prefix: text.length - m[3].length };
  }
  function duet(rows, reference) {
    const inline = [],
      standalone = [];
    reference.forEach((l, i) => {
      const label = singer(l.text);
      if (!label) return;
      if (label.text) inline.push({ ...label, at: l.at });
      else if (reference[i + 1] && reference[i + 1].at - l.at <= 1000)
        standalone.push({ ...label, at: reference[i + 1].at, remove: l });
    });
    const roles = (events) => [...new Set(events.map((r) => r.name).filter((n) => !group.test(n)))];
    const events = roles(standalone).length >= 2 ? standalone : inline;
    const names = roles(events);
    if (names.length < 2) return rows;
    const markers = new Set(events.map((r) => r.remove));
    let j = -1;
    return rows
      .filter((l) => !markers.has(l))
      .map((l) => {
        while (j + 1 < events.length && events[j + 1].at <= l.at + 350) j++;
        const tag = singer(l.text);
        if (tag?.text && (names.includes(tag.name) || group.test(tag.name))) {
          let cut = tag.prefix;
          l.text = tag.text;
          l.words = l.words.flatMap((w) => {
            const text = w.text.slice(cut);
            cut = Math.max(0, cut - w.text.length);
            return text ? [{ ...w, text }] : [];
          });
        }
        l.flipped = j >= 0 && names.indexOf(events[j].name) % 2 === 1;
        return l;
      });
  }
  // Mirror LyricPlaybackTimeline. An overlapping second vocalist keeps the
  // group's scroll anchor even if the lead finishes first. Cache the active
  // set until the next start/end so a long score isn't scanned every frame.
  function voices(lines) {
    if (!lines.some((l) => l.flipped)) return;
    const owner = [],
      latestEnd = [],
      primary = [],
      playing = [];
    const end = (i) => lines[i].at + (lines[i].len || 0);
    lines.forEach((line, i) => {
      for (const stack of [primary, playing])
        while (stack.length && end(stack.at(-1)) <= line.at) stack.pop();
      owner[i] = line.flipped ? (primary.at(-1) ?? owner[playing.at(-1)] ?? i) : i;
      if (!line.flipped) primary.push(i);
      playing.push(i);
      latestEnd[i] = Math.max(latestEnd[i - 1] ?? -Infinity, end(i));
    });
    let previous, from, until, value;
    return (pos, last) => {
      if (last < 0) return;
      if (previous === last && pos >= from && pos < until) return value;
      previous = last;
      from = pos;
      until = lines[last + 1]?.at ?? Infinity;
      const active = [];
      let lead;
      for (let i = last; i >= 0 && latestEnd[i] > pos; i--) {
        if (end(i) <= pos) continue;
        if (!lines[i].flipped) lead ??= i;
        active.push(i);
        until = Math.min(until, end(i));
      }
      if (!active.length) active.push(last);
      value = { anchor: lead ?? owner[active[0]], active };
      return value;
    };
  }
  return { parse, duet, time, voices };
})();
