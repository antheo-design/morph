import type { LeakCounts, LeakListener, LeakObserver } from '../types.js';

/**
 * The unmount leak probe, installed in the page right after the virtual clock and before any bundle code: it wraps
 * requestAnimationFrame, the timers, `EventTarget.prototype.addEventListener` / `removeEventListener` (and the legacy
 * `MediaQueryList.addListener`), and the three observers, and keeps what is still live. After the component is
 * unmounted, `report()` says what survived:
 *
 * - `raf`: frames still pending that were requested after `mark()` (a loop that keeps requesting frames after the
 *   settle time leaves exactly one; a single frame already queued at unmount has run by then and leaves none);
 * - `intervals`: intervals never cleared;
 * - `timeouts`: timeouts still pending at the end of the window (one that fired once and re-armed nothing is gone; one
 *   that re-arms is always pending; so is one longer than the window, which the runner makes up to 10 s);
 * - `listeners`: listeners on targets that outlive the component (window, document, html, body, any element still in
 *   the document, `visualViewport`, `MediaQueryList`s and any other non-node target); listeners on the component's own
 *   elements, removed with them, are collected with them and do not count;
 * - `observers`: observers that still observe something.
 */
export const LEAK_PROBE_SCRIPT = `(() => {
  let seq = 0;
  let markSeq = Infinity;
  const frames = new Map();
  const timeouts = new Map();
  const intervals = new Map();
  const rawRaf = window.requestAnimationFrame;
  const rawCaf = window.cancelAnimationFrame;
  const rawSetTimeout = window.setTimeout;
  const rawClearTimeout = window.clearTimeout;
  const rawSetInterval = window.setInterval;
  const rawClearInterval = window.clearInterval;
  window.requestAnimationFrame = function (cb) {
    const s = ++seq;
    let id = 0;
    id = rawRaf.call(window, function (time) { frames.delete(id); return typeof cb === 'function' ? cb(time) : undefined; });
    frames.set(id, s);
    return id;
  };
  window.cancelAnimationFrame = function (id) { frames.delete(id); return rawCaf.call(window, id); };
  window.setTimeout = function (fn, ms, ...args) {
    const s = ++seq;
    let id = 0;
    const wrapped = typeof fn === 'function' ? function (...a) { timeouts.delete(id); return fn.apply(this, a); } : fn;
    id = rawSetTimeout.call(window, wrapped, ms, ...args);
    timeouts.set(id, { seq: s, due: performance.now() + Math.max(0, Number(ms) || 0) });
    return id;
  };
  window.setInterval = function (fn, ms, ...args) {
    const id = rawSetInterval.call(window, fn, ms, ...args);
    intervals.set(id, ++seq);
    return id;
  };
  // the two clear functions are interchangeable in browsers: either one clears a timeout or an interval
  window.clearTimeout = function (id) { timeouts.delete(id); intervals.delete(id); return rawClearTimeout.call(window, id); };
  window.clearInterval = function (id) { timeouts.delete(id); intervals.delete(id); return rawClearInterval.call(window, id); };

  // listeners, by target, then by type and capture (the DOM's identity for a listener), then by callback
  const live = new Map();
  const proto = EventTarget.prototype;
  const rawAdd = proto.addEventListener;
  const rawRemove = proto.removeEventListener;
  const captureOf = (o) => (typeof o === 'boolean' ? o : !!(o && o.capture));
  proto.addEventListener = function (type, cb, options) {
    if (cb == null) return rawAdd.call(this, type, cb, options);
    const target = this;
    const key = String(type) + '|' + captureOf(options);
    const known = live.get(target)?.get(key)?.get(cb);
    // the same listener twice is one listener (the browser ignores the second add)
    if (known) return rawAdd.call(target, type, known.actual, options);
    const signal = options && typeof options === 'object' ? options.signal : undefined;
    if (signal && signal.aborted) return rawAdd.call(target, type, cb, options);
    const entry = { actual: cb };
    const forget = () => {
      const byKey = live.get(target);
      const byCb = byKey && byKey.get(key);
      if (!byCb || byCb.get(cb) !== entry) return;
      byCb.delete(cb);
      if (!byCb.size) byKey.delete(key);
      if (!byKey.size) live.delete(target);
    };
    // a once listener removes itself when it runs: the probe forgets it then too
    if (options && typeof options === 'object' && options.once) {
      entry.actual = function (event) { forget(); return typeof cb === 'function' ? cb.call(this, event) : cb.handleEvent(event); };
    }
    let byKey = live.get(target);
    if (!byKey) live.set(target, (byKey = new Map()));
    let byCb = byKey.get(key);
    if (!byCb) byKey.set(key, (byCb = new Map()));
    byCb.set(cb, entry);
    if (signal) rawAdd.call(signal, 'abort', forget, { once: true });
    return rawAdd.call(target, type, entry.actual, options);
  };
  proto.removeEventListener = function (type, cb, options) {
    const key = String(type) + '|' + captureOf(options);
    const byKey = live.get(this);
    const byCb = byKey && byKey.get(key);
    const entry = byCb && byCb.get(cb);
    if (!entry) return rawRemove.call(this, type, cb, options);
    byCb.delete(cb);
    if (!byCb.size) byKey.delete(key);
    if (!byKey.size) live.delete(this);
    return rawRemove.call(this, type, entry.actual, options);
  };
  // the legacy MediaQueryList API is, by the spec, an event listener of type change without capture
  if (window.MediaQueryList && MediaQueryList.prototype.addListener) {
    MediaQueryList.prototype.addListener = function (cb) { return this.addEventListener('change', cb); };
    MediaQueryList.prototype.removeListener = function (cb) { return this.removeEventListener('change', cb); };
  }

  // observers that observe something, by kind
  const observed = new Map();
  for (const kind of ['ResizeObserver', 'IntersectionObserver', 'MutationObserver']) {
    const Base = window[kind];
    if (typeof Base !== 'function') continue;
    const Probe = class extends Base {
      observe(target, options) {
        const result = super.observe(target, options);
        let seen = observed.get(this);
        if (!seen) observed.set(this, (seen = { kind, targets: new Set() }));
        seen.targets.add(target);
        return result;
      }
      unobserve(target) {
        const seen = observed.get(this);
        if (seen) { seen.targets.delete(target); if (!seen.targets.size) observed.delete(this); }
        return super.unobserve(target);
      }
      disconnect() { observed.delete(this); return super.disconnect(); }
    };
    // MutationObserver has no unobserve: the probe adds none
    if (typeof Base.prototype.unobserve !== 'function') delete Probe.prototype.unobserve;
    Object.defineProperty(Probe, 'name', { value: Base.name });
    window[kind] = Probe;
  }

  const label = (t) => {
    if (t === window) return 'window';
    if (t === document) return 'document';
    if (t === document.documentElement) return 'html';
    if (t === document.body) return 'body';
    if (window.visualViewport && t === window.visualViewport) return 'visualViewport';
    if (window.MediaQueryList && t instanceof MediaQueryList) return 'matchMedia(' + t.media + ')';
    if (t instanceof Node) {
      // the component's own elements, removed from the document with it: their listeners go with them
      if (!t.isConnected) return null;
      return t instanceof Element ? t.tagName.toLowerCase() + (t.id ? '#' + t.id : '') : t.nodeName;
    }
    return (t && t.constructor && t.constructor.name) || 'EventTarget';
  };
  window.__morphLeaks = {
    mark() { markSeq = seq; },
    horizon() {
      let last = performance.now();
      for (const t of timeouts.values()) last = Math.max(last, t.due);
      return last - performance.now();
    },
    report() {
      let raf = 0;
      for (const s of frames.values()) if (s > markSeq) raf++;
      const listeners = new Map();
      for (const [target, byKey] of live) {
        const where = label(target);
        if (where === null) continue;
        for (const [key, byCb] of byKey) {
          const type = key.slice(0, key.lastIndexOf('|'));
          const id = where + '\\u0000' + type;
          const row = listeners.get(id) || { target: where, type, count: 0 };
          row.count += byCb.size;
          listeners.set(id, row);
        }
      }
      const observers = new Map();
      for (const seen of observed.values()) observers.set(seen.kind, (observers.get(seen.kind) || 0) + 1);
      return {
        raf,
        intervals: intervals.size,
        timeouts: timeouts.size,
        listeners: [...listeners.values()],
        observers: [...observers].map(([kind, count]) => ({ kind, count })),
      };
    },
  };
})();`;

const listenerKey = (l: { target: string; type: string }): string => `${l.target}\u0000${l.type}`;

function sortCounts(counts: LeakCounts): LeakCounts {
  return {
    ...counts,
    listeners: [...counts.listeners].sort((a, b) => a.target.localeCompare(b.target) || a.type.localeCompare(b.type)),
    observers: [...counts.observers].sort((a, b) => a.kind.localeCompare(b.kind)),
  };
}

/** What `a` leaves that `b` does not: every count less `b`'s, never below zero (listeners by target and type). */
export function subtractLeaks(a: LeakCounts, b: LeakCounts): LeakCounts {
  const theirs = new Map(b.listeners.map((l) => [listenerKey(l), l.count]));
  const listeners: LeakListener[] = [];
  for (const l of a.listeners) {
    const count = l.count - (theirs.get(listenerKey(l)) ?? 0);
    if (count > 0) listeners.push({ target: l.target, type: l.type, count });
  }
  const theirObservers = new Map(b.observers.map((o) => [o.kind, o.count]));
  const observers: LeakObserver[] = [];
  for (const o of a.observers) {
    const count = o.count - (theirObservers.get(o.kind) ?? 0);
    if (count > 0) observers.push({ kind: o.kind, count });
  }
  return sortCounts({ raf: Math.max(0, a.raf - b.raf), intervals: Math.max(0, a.intervals - b.intervals), timeouts: Math.max(0, a.timeouts - b.timeouts), listeners, observers });
}

export function noLeaks(c: LeakCounts): boolean {
  return c.raf === 0 && c.intervals === 0 && c.timeouts === 0 && c.listeners.length === 0 && c.observers.length === 0;
}

/** One line for a diagnostic: `2 rAF loops, 1 interval, window resize ×1`. */
export function describeLeaks(c: LeakCounts): string {
  const parts: string[] = [];
  if (c.raf) parts.push(`${c.raf} requestAnimationFrame loop${c.raf === 1 ? '' : 's'}`);
  if (c.intervals) parts.push(`${c.intervals} interval${c.intervals === 1 ? '' : 's'}`);
  if (c.timeouts) parts.push(`${c.timeouts} re-armed or pending timeout${c.timeouts === 1 ? '' : 's'}`);
  for (const l of c.listeners) parts.push(`${l.target} ${l.type} listener${l.count === 1 ? '' : ` ×${l.count}`}`);
  for (const o of c.observers) parts.push(`${o.count} ${o.kind}${o.count === 1 ? '' : 's'}`);
  return parts.join(', ');
}

/** Checks the shape of what the page's probe returned (it crosses from the page as plain JSON). */
export function readLeakReport(value: unknown): LeakCounts {
  const record = (v: unknown): Record<string, unknown> => {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new Error('the leak probe returned no report');
    return Object.fromEntries(Object.entries(v));
  };
  const num = (v: unknown): number => {
    if (typeof v !== 'number' || !Number.isFinite(v) || v < 0) throw new Error('the leak probe returned a bad count');
    return v;
  };
  const str = (v: unknown): string => {
    if (typeof v !== 'string') throw new Error('the leak probe returned a bad name');
    return v;
  };
  const list = (v: unknown): unknown[] => {
    if (!Array.isArray(v)) throw new Error('the leak probe returned a bad list');
    return v;
  };
  const r = record(value);
  return sortCounts({
    raf: num(r['raf']),
    intervals: num(r['intervals']),
    timeouts: num(r['timeouts']),
    listeners: list(r['listeners']).map((x) => {
      const l = record(x);
      return { target: str(l['target']), type: str(l['type']), count: num(l['count']) };
    }),
    observers: list(r['observers']).map((x) => {
      const o = record(x);
      return { kind: str(o['kind']), count: num(o['count']) };
    }),
  });
}
