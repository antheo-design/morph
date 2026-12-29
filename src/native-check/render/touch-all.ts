import { messageOfThrown, RenderError } from './errors.js';
import type { HostNode } from './host.js';
import type { Screen } from './index.js';
import type { Phone, PressHandlers } from './phone.js';
import { gesturesOn } from './stand-ins/gestures.js';
import { dragThatBegins, longestHold, playPan, playTap } from './stand-ins/touches.js';
import { elementFor, seen, undrawn, type NativeElement } from './tree.js';

/** The longest any wait of an ordinary component lasts (a toast, a tooltip, a copied note). */
const A_WHILE = 5000;
/** Enough for every control of a dense table; a component that makes new ones without end stops here. */
const MOST = 120;

type Act = { does: string; run: () => Promise<unknown> };

const called = (element: NativeElement): string => JSON.stringify((element.name ?? (element.text.trim() || element.props['placeholder'] || element.type)) as string);

/**
 * What a finger can do with a gesture detector. The tree leaves the detector out, so the first view drawn in it gives
 * its name, and the gesture is played on the detector itself.
 */
function gestureActs(phone: Phone, node: HostNode): Act[] {
  const [drawn] = seen(phone, node.children);
  if (!drawn) return [];
  const said = called(elementFor(phone, drawn));
  const has = (...kinds: Parameters<typeof gesturesOn>[2] & object): boolean => gesturesOn(phone, node, kinds).length > 0;
  const acts: Act[] = [];
  if (has('Tap', 'Native', 'Manual')) acts.push({ does: `tap ${said}`, run: () => playTap(phone, node, undefined, 50) });
  if (has('LongPress')) acts.push({ does: `hold ${said}`, run: () => playTap(phone, node, undefined, longestHold(phone, node)) });
  if (has('Pan', 'Fling')) acts.push({ does: `drag ${said}`, run: () => playPan(phone, node, dragThatBegins(phone, node)) });
  return acts;
}

/** What a finger can do with a view: press it, type into it, drag it. */
function actsOn(phone: Phone, screen: Screen, node: HostNode): Act[] {
  if (node.props['$kind'] === 'GestureDetector') return gestureActs(phone, node);
  const press = node.props['$press'] as PressHandlers | undefined;
  if (press?.disabled) return [];
  const element = elementFor(phone, node);
  const said = called(element);
  // a field that is only read opens no keyboard
  if (/TextInput/.test(node.view) && (node.props['editable'] === false || node.props['readOnly'] === true)) return [];
  if (/TextInput/.test(node.view)) return [{ does: `type into ${said}`, run: async () => (await screen.type(element, 'a1'), screen.submit(element)) }];
  const acts: Act[] = [];
  if (press && (press.press || press.down || press.long)) acts.push({ does: `press ${said}`, run: () => screen.press(element) });
  // it hears the finger without answering a press: Motion's `onTap` and `whileTap` on a box
  if (!press && ['onTouchStart', 'onTouchEnd'].some((name) => typeof node.props[name] === 'function')) acts.push({ does: `touch ${said}`, run: () => screen.press(element) });
  if (press?.long) acts.push({ does: `hold ${said}`, run: () => screen.longPress(element) });
  if (typeof node.props['onResponderMove'] === 'function') acts.push({ does: `drag ${said}`, run: () => screen.pan(element, { dx: 60, dy: 40 }) });
  return acts;
}

/**
 * Uses everything on the screen once, in the order it is found, what appears on the way included, with a while between
 * one touch and the next. Then the component leaves the screen. It says nothing about whether the right thing happened:
 * it finds the handlers, timers and clean ups that crash. A fault names what was being done (`during`).
 */
export async function touchAll(phone: Phone, screen: Screen): Promise<string[]> {
  const did: string[] = [];
  const seen = new Set<string>();
  const step = async (does: string, run: () => Promise<unknown>): Promise<void> => {
    did.push(does);
    try {
      await run();
      await screen.advance(400);
    } catch (error) {
      const fault = error instanceof RenderError ? error : new RenderError('thrown', messageOfThrown(error));
      fault.during ??= does;
      throw fault;
    }
  };
  while (did.length < MOST) {
    const modal = [...phone.host.walk()].filter(({ node }) => node.view === 'RCTModalHostView' && !undrawn(phone, node)).at(-1)?.node;
    let next: Act | undefined;
    for (const { node, around } of phone.host.walk(modal ? [modal] : undefined)) {
      if ([node, ...around].some((n) => undrawn(phone, n) || (phone.styleOf(n)['pointerEvents'] ?? n.props['pointerEvents']) === 'none')) continue;
      next = actsOn(phone, screen, node).find((act) => !seen.has(`${node.tag} ${act.does.split(' ')[0]}`));
      if (next) {
        seen.add(`${node.tag} ${next.does.split(' ')[0]}`);
        break;
      }
    }
    if (next) await step(next.does, next.run);
    // an open Modal hides the rest: when it has nothing left, it is closed as Android's back button closes it
    else if (modal && !seen.has(`${modal.tag} back`)) {
      seen.add(`${modal.tag} back`);
      await step('go back', () => screen.back());
    } else break;
  }
  await step('wait', () => screen.advance(A_WHILE));
  await step('leave the screen', () => screen.unmount());
  return did;
}
