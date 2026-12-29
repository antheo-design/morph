import type { Phone } from '../phone.js';
import type { HostNode } from '../host.js';
import { gesturesOn, wasActivated, type Recognizer } from './gestures.js';

export interface PanOptions {
  /** how far the finger moves once the gesture has begun, in points */
  dx?: number;
  dy?: number;
  /** its speed as it lifts, in points a second; worked out from the way and the time unless given */
  velocityX?: number;
  velocityY?: number;
  /** how many moves it is made of (default 8) */
  steps?: number;
  /** how long it takes, in milliseconds (default 160) */
  ms?: number;
  /** where the finger comes down, from the view's own corner (default its middle) */
  at?: { x: number; y: number };
}

/** The library's own defaults, in milliseconds. */
const LONG = 500;
const LONGEST_TAP = 500;
const BETWEEN_TAPS = 200;

const number = (value: unknown, otherwise: number): number => (typeof value === 'number' ? value : otherwise);

interface Taps {
  count: number;
  /** gives the taps up when no more come */
  timer: number;
}
/** Taps counted so far, for gestures that take more than one: by view and place among its gestures. */
const counted = new WeakMap<Phone, Map<string, Taps>>();

function pointer(phone: Phone, node: HostNode, at?: { x: number; y: number }): { event: Record<string, unknown>; x: number; y: number } {
  const frame = phone.frameOf(node);
  const x = at?.x ?? frame.width / 2;
  const y = at?.y ?? frame.height / 2;
  return { x, y, event: { x, y, absoluteX: frame.x + x, absoluteY: frame.y + y, numberOfPointers: 1, pointerType: 0, handlerTag: node.tag, target: node.tag } };
}
const touchEvent = (event: Record<string, unknown>, down: boolean): Record<string, unknown> => {
  const touch = { id: 0, x: event['x'], y: event['y'], absoluteX: event['absoluteX'], absoluteY: event['absoluteY'] };
  return { handlerTag: event['handlerTag'], numberOfTouches: down ? 1 : 0, state: 2, eventType: down ? 1 : 3, pointerType: 0, allTouches: [touch], changedTouches: [touch] };
};
const CONTROL = { begin: () => {}, activate: () => {}, fail: () => {}, end: () => {} };

/** How long a finger rests for every long press of a view to have begun, in milliseconds. */
export function longestHold(phone: Phone, node: HostNode): number {
  return Math.max(0, ...gesturesOn(phone, node, ['LongPress']).map((g) => number(g.config['minDurationMs'], LONG))) + 100;
}

/** A finger comes down on a view with gestures, rests, and lifts. False when none of them takes a tap or a long press. */
export async function playTap(phone: Phone, node: HostNode, at: { x: number; y: number } | undefined, hold: number): Promise<boolean> {
  // a gesture that waits for another is judged after it
  const all = gesturesOn(phone, node).sort((a, b) => a.waitsFor.length - b.waitsFor.length);
  if (!all.some((g) => TAPS.includes(g.kind))) return false;
  const { event } = pointer(phone, node, at);
  await phone.act(() => {
    for (const g of all) {
      g.touches('Down', touchEvent(event, true), CONTROL);
      if (g.kind !== 'Hover' && g.kind !== 'Pinch' && g.kind !== 'Rotation' && g.kind !== 'Manual') g.tell('begin', event);
    }
  });

  let waited = 0;
  const held = new Set<Recognizer>();
  for (const g of all.filter((g) => g.kind === 'LongPress').sort((a, b) => number(a.config['minDurationMs'], LONG) - number(b.config['minDurationMs'], LONG))) {
    const after = number(g.config['minDurationMs'], LONG);
    if (after > hold) break;
    await phone.advance(after - waited);
    waited = after;
    held.add(g);
    await phone.act(() => g.tell('activate', { ...event, duration: waited }));
  }
  await phone.advance(hold - waited);

  await phone.act(() => {
    const won = [...held].map((g) => g.is);
    for (const g of all) {
      g.touches('Up', touchEvent(event, false), CONTROL);
      if (g.kind === 'LongPress' || g.kind === 'Native') {
        const ok = g.kind === 'Native' || held.has(g);
        if (g.kind === 'Native') g.tell('activate', { ...event, pointerInside: true });
        if (ok) g.tell('end', { ...event, duration: hold }, true);
        g.tell('finalize', { ...event, duration: hold }, ok);
      } else if (g.kind === 'Tap') tap(phone, (o) => `${node.tag} ${all.indexOf(o)}`, g, all, event, won, hold <= number(g.config['maxDurationMs'], LONGEST_TAP));
      else if (g.kind === 'Pan' || g.kind === 'Fling') g.tell('finalize', event, false);
    }
  });
  return true;
}
const TAPS = ['Tap', 'LongPress', 'Native', 'Manual'];

/** One tap has ended: enough of them, one too few, or enough while another gesture may still win. `won` are those that did. */
function tap(phone: Phone, keyOf: (g: Recognizer) => string, g: Recognizer, all: readonly Recognizer[], event: Record<string, unknown>, won: unknown[], inTime: boolean): void {
  const counts = counted.get(phone) ?? new Map<string, Taps>();
  counted.set(phone, counts);
  const key = keyOf(g);
  const before = counts.get(key);
  if (before) phone.clock.cancel(before.timer);
  counts.delete(key);
  if (!inTime || won.some((w) => g.waitsFor.includes(w))) return g.tell('finalize', event, false);
  const count = (before?.count ?? 0) + 1;
  const later = (ms: number, run: () => void): void => {
    counts.set(key, { count, timer: phone.clock.after(ms, () => (counts.delete(key), run())) });
  };
  const succeed = (): void => {
    g.tell('activate', event);
    g.tell('end', event, true);
    g.tell('finalize', event, true);
  };
  if (count < number(g.config['numberOfTaps'], 1)) return later(number(g.config['maxDelayMs'], BETWEEN_TAPS), () => g.tell('finalize', event, false));
  // a single tap beside a double one: it is known only once no second tap came
  const rivals = all.filter((o) => g.waitsFor.includes(o.is) && counts.has(keyOf(o)));
  if (rivals.length === 0) {
    won.push(g.is);
    return succeed();
  }
  return later(Math.max(...rivals.map((o) => number(o.config['maxDelayMs'], BETWEEN_TAPS))), succeed);
}

/** Along the way from 0 to (dx, dy), how much of it is needed to pass a limit; infinite when it is never passed. */
function reach(config: Record<string, unknown>, which: 'activeOffset' | 'failOffset', dx: number, dy: number): number {
  const passes = (axis: 'X' | 'Y', d: number): number => {
    const limit = config[`${which}${axis}${d < 0 ? 'Start' : 'End'}`];
    return typeof limit !== 'number' || d === 0 ? Infinity : Math.abs(limit / d);
  };
  return Math.min(passes('X', dx), passes('Y', dy));
}
/** Whether a pan gesture begins when a finger goes this way. How far it must go first is not counted. */
function begins({ config }: Recognizer, dx: number, dy: number): boolean {
  const limited = Object.keys(config).some((name) => /^activeOffset/.test(name));
  const active = limited ? reach(config, 'activeOffset', dx, dy) : 0;
  return config['manualActivation'] !== true && active < Infinity && active < reach(config, 'failOffset', dx, dy);
}

/** Whether a fling gesture goes this way: a finger counts for the side it goes to most. */
function flies({ config }: Recognizer, dx: number, dy: number): boolean {
  const direction = Math.abs(dx) >= Math.abs(dy) ? (dx > 0 ? 1 : 2) : dy < 0 ? 4 : 8;
  return (number(config['direction'], 1) & direction) !== 0;
}

/** Both ways at once first, then one at a time: a sheet begins only downwards, a row to delete only to the left. */
const WAYS = [{ dx: 60, dy: 40 }, { dx: 60, dy: 0 }, { dx: -60, dy: 0 }, { dx: 0, dy: 60 }, { dx: 0, dy: -60 }];

/** A drag that some pan or fling of a view takes. */
export function dragThatBegins(phone: Phone, node: HostNode): PanOptions {
  const all = gesturesOn(phone, node, ['Pan', 'Fling']);
  return WAYS.find(({ dx, dy }) => all.some((g) => (g.kind === 'Pan' ? begins(g, dx, dy) : flies(g, dx, dy)))) ?? { dx: 60, dy: 40 };
}

/**
 * A finger drags across a view: a pan or fling of Gesture Handler, a PanResponder, or plain touch handlers. `under` are
 * the views under the finger, the innermost first: React Native tells them of the touch until a gesture has it.
 */
export async function playPan(phone: Phone, node: HostNode, move: PanOptions, under: readonly HostNode[] = []): Promise<void> {
  const { dx = 0, dy = 0, steps = 8, ms = 160 } = move;
  const { event, x, y } = pointer(phone, node, move.at);
  const speed = { velocityX: move.velocityX ?? (dx / ms) * 1000, velocityY: move.velocityY ?? (dy / ms) * 1000 };
  const at = (part: number): Record<string, unknown> => ({ ...event, x: x + dx * part, y: y + dy * part, absoluteX: Number(event['absoluteX']) + dx * part, absoluteY: Number(event['absoluteY']) + dy * part, translationX: dx * part, translationY: dy * part, ...speed });

  if (typeof node.props['onResponderMove'] === 'function') {
    const native = (part: number): Record<string, unknown> => ({ locationX: at(part)['x'], locationY: at(part)['y'], pageX: at(part)['absoluteX'], pageY: at(part)['absoluteY'], timestamp: phone.clock.elapsed, touches: part < 1 ? [{}] : [], changedTouches: [{}] });
    const asks = (which: string): boolean => {
      const ask = node.props[which];
      return typeof ask === 'function' && (ask as (e: object) => unknown)(phone.event(node, native(1 / steps))) === true;
    };
    let takes = false;
    await phone.act(() => {
      takes = asks('onStartShouldSetResponder') || asks('onMoveShouldSetResponder');
      if (takes) phone.tell(node, 'onResponderGrant', native(0));
    });
    if (!takes) return;
    for (let i = 1; i <= steps; i++) {
      await phone.advance(ms / steps);
      await phone.act(() => phone.tell(node, 'onResponderMove', native(i / steps)));
    }
    await phone.act(() => phone.tell(node, 'onResponderRelease', native(1)));
    return;
  }

  const all = gesturesOn(phone, node, ['Pan', 'Fling', 'Tap', 'LongPress', 'Native']);
  const pans = all.filter((g) => g.kind === 'Pan' && begins(g, dx, dy));
  const flings = all.filter((g) => g.kind === 'Fling' && flies(g, dx, dy));
  const manual = all.filter((g) => g.kind === 'Pan' && g.config['manualActivation'] === true);
  const touch = (handler: string, part: number): Promise<void> =>
    phone.act(() => {
      const finger = { locationX: at(part)['x'], locationY: at(part)['y'], pageX: at(part)['absoluteX'], pageY: at(part)['absoluteY'], identifier: 1, target: under[0]?.tag, timestamp: phone.clock.elapsed };
      // one event for all of them: each view gets the same object
      const native = { ...finger, touches: handler === 'onTouchStart' || handler === 'onTouchMove' ? [finger] : [], changedTouches: [finger] };
      for (const { tag } of under) {
        const view = phone.host.find(tag)?.node;
        if (typeof view?.props[handler] === 'function') phone.tell(view, handler, native);
      }
    });
  await phone.act(() => all.forEach((g) => (g.touches('Down', touchEvent(event, true), CONTROL), g.tell('begin', at(0)))));
  await touch('onTouchStart', 0);
  const wait = Math.max(0, ...pans.map((g) => number(g.config['activateAfterLongPress'], 0)));
  if (wait) await phone.advance(wait);
  await phone.act(() => {
    // a finger that goes away ends every tap, and every pan that does not go its way
    for (const g of all) if (!pans.includes(g) && !flings.includes(g) && !manual.includes(g)) g.tell('finalize', at(0), false);
    for (const g of pans) g.tell('activate', { ...at(0), changeX: 0, changeY: 0 });
  });
  if (pans.length) await touch('onTouchCancel', 0);
  for (let i = 1; i <= steps; i++) {
    await phone.advance(ms / steps);
    await phone.act(() => {
      for (const g of all) g.touches('Move', touchEvent(at(i / steps), true), CONTROL);
      for (const g of pans) g.tell('update', { ...at(i / steps), changeX: dx / steps, changeY: dy / steps });
    });
    const begun = manual.filter((g) => !pans.includes(g) && wasActivated(phone, g));
    await phone.act(() => begun.forEach((g) => g.tell('activate', { ...at(i / steps), changeX: 0, changeY: 0 })));
    if (begun.length && !pans.length) await touch('onTouchCancel', i / steps);
    pans.push(...begun);
    if (!pans.length) await touch('onTouchMove', i / steps);
  }
  await phone.act(() => {
    for (const g of all) g.touches('Up', touchEvent(at(1), false), CONTROL);
    for (const g of [...flings, ...pans]) {
      if (g.kind === 'Fling') g.tell('activate', at(1));
      g.tell('end', at(1), true);
      g.tell('finalize', at(1), true);
    }
    for (const g of manual) if (!pans.includes(g)) g.tell('finalize', at(1), false);
  });
  if (!pans.length) await touch('onTouchEnd', 1);
}

/**
 * Any gesture, by its kind, with the events of a test's own making: `[{ scale: 1.2 }, { scale: 2 }]` for a pinch. The
 * first event begins it, every one updates it, the last one ends it.
 */
export async function playGesture(phone: Phone, g: Recognizer, node: HostNode, events: readonly Record<string, unknown>[]): Promise<void> {
  const { event } = pointer(phone, node);
  const full = events.map((e) => ({ ...event, focalX: event['x'], focalY: event['y'], anchorX: event['x'], anchorY: event['y'], velocity: 0, ...e }));
  const first = full[0] ?? event;
  const last = full.at(-1) ?? event;
  await phone.act(() => (g.tell('begin', first), g.tell('activate', first)));
  for (const e of full) {
    await phone.advance(16);
    await phone.act(() => g.tell('update', e));
  }
  await phone.act(() => (g.tell('end', last, true), g.tell('finalize', last, true)));
}
