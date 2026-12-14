import type { Locator, Page } from 'playwright-core';
import { STEP_KEYS, type StepLocator, type StepStateMismatch, type VerifyStep } from '../types.js';
import { MorphError } from '../utils/errors.js';

/** The longest virtual wait one step may ask for, ms: stepping virtual time costs about as much real time. */
export const MAX_STEP_WAIT = 5000;
/** The longest script verify runs: every step costs a shot and a few evaluations in every framework. */
export const MAX_STEPS = 24;
/** A drag (X6): at most this many pointer moves, and an offset at most this far in each axis, CSS px. */
export const MAX_DRAG_MOVES = 30;
export const MAX_DRAG_PX = 2000;
/** A drag's defaults: a few moves over a sixth of a second, as a quick hand drags. */
const DRAG_MOVES = 5;
const DRAG_MS = 160;
/** How long a locator that matched may take to answer, real ms (it is already in the page: this only guards a hang). */
const LOCATOR_TIMEOUT = 2000;

type Role = Parameters<Page['getByRole']>[0];

/** Every role Playwright's role locator knows (its own list): a step's role is checked against it, not cast. */
const ROLES: readonly Role[] = ['alert', 'alertdialog', 'application', 'article', 'banner', 'blockquote', 'button', 'caption', 'cell', 'checkbox', 'code', 'columnheader', 'combobox', 'complementary', 'contentinfo', 'definition', 'deletion', 'dialog', 'directory', 'document', 'emphasis', 'feed', 'figure', 'form', 'generic', 'grid', 'gridcell', 'group', 'heading', 'img', 'insertion', 'link', 'list', 'listbox', 'listitem', 'log', 'main', 'marquee', 'math', 'meter', 'menu', 'menubar', 'menuitem', 'menuitemcheckbox', 'menuitemradio', 'navigation', 'none', 'note', 'option', 'paragraph', 'presentation', 'progressbar', 'radio', 'radiogroup', 'region', 'row', 'rowgroup', 'rowheader', 'scrollbar', 'search', 'searchbox', 'separator', 'slider', 'spinbutton', 'status', 'strong', 'subscript', 'superscript', 'switch', 'tab', 'table', 'tablist', 'tabpanel', 'term', 'textbox', 'time', 'timer', 'toolbar', 'tooltip', 'tree', 'treegrid', 'treeitem'];

/** The DOM state compared after every step, on every element of the component that carries it. */
const STATE_ATTRIBUTES = ['aria-expanded', 'aria-selected', 'aria-checked', 'aria-pressed', 'aria-current', 'aria-valuenow', 'aria-valuetext', 'data-state', 'open'];

const KEYS: readonly string[] = STEP_KEYS;

/** A step that could not be carried out on a page: its target matched nothing there, or the action itself failed. */
export class StepError extends Error {
  constructor(
    readonly kind: 'missing' | 'failed',
    message: string,
  ) {
    super(message);
  }
}

export function describeLocator(loc: StepLocator): string {
  if ('role' in loc) return `role ${loc.role}${loc.name === undefined ? '' : ` named ${JSON.stringify(loc.name)}`}`;
  if ('text' in loc) return `text ${JSON.stringify(loc.text)}`;
  return `selector ${loc.selector}`;
}

function badStep(index: number, message: string): MorphError {
  return new MorphError('bad-step', `step ${index + 1}: ${message}`);
}

function checkLocator(loc: StepLocator | undefined, index: number): void {
  if (typeof loc !== 'object' || loc === null) throw badStep(index, 'needs a target (role, text or selector)');
  const kinds = ['role' in loc, 'text' in loc, 'selector' in loc].filter(Boolean).length;
  if (kinds !== 1) throw badStep(index, 'a target is exactly one of role, text or selector');
  if ('role' in loc) {
    if (!ROLES.some((r) => r === loc.role)) throw badStep(index, `${JSON.stringify(loc.role)} is not an ARIA role`);
    if (loc.name !== undefined && typeof loc.name !== 'string') throw badStep(index, 'a role name is a string');
  } else if ('text' in loc) {
    if (typeof loc.text !== 'string' || !loc.text) throw badStep(index, 'a text target is a non-empty string');
  } else if (typeof loc.selector !== 'string' || !loc.selector.trim()) throw badStep(index, 'a selector is a non-empty string');
}

/**
 * Checks a script before anything renders (it may come from JSON): every step is named, uniquely, has an action it can
 * carry out and the target and text or key that action needs, and waits a finite virtual time under the cap.
 */
export function checkSteps(steps: VerifyStep[]): void {
  if (!Array.isArray(steps)) throw new MorphError('bad-step', 'steps is a list');
  if (steps.length > MAX_STEPS) throw new MorphError('bad-step', `a script has at most ${MAX_STEPS} steps (this one has ${steps.length})`);
  const names = new Set<string>();
  steps.forEach((step, i) => {
    if (typeof step !== 'object' || step === null) throw badStep(i, 'is not an object');
    if (typeof step.name !== 'string' || !step.name.trim()) throw badStep(i, 'needs a name');
    if (names.has(step.name)) throw badStep(i, `the name ${JSON.stringify(step.name)} is used twice`);
    names.add(step.name);
    if (step.wait !== undefined && (typeof step.wait !== 'number' || !Number.isFinite(step.wait) || step.wait < 0 || step.wait > MAX_STEP_WAIT)) throw badStep(i, `wait is virtual ms from 0 to ${MAX_STEP_WAIT}`);
    switch (step.action) {
      case 'click':
      case 'hover':
      case 'focus':
      case 'right-click':
        checkLocator(step.target, i);
        return;
      case 'type':
        checkLocator(step.target, i);
        if (typeof step.text !== 'string' || !step.text) throw badStep(i, 'type needs the text to type');
        return;
      case 'press':
        if (typeof step.key !== 'string' || !(KEYS.includes(step.key) || [...step.key].length === 1)) throw badStep(i, `press takes one of ${STEP_KEYS.join(', ')} or a single character, not ${JSON.stringify(step.key)}`);
        if (step.target !== undefined) checkLocator(step.target, i);
        if (step.hold !== undefined && (typeof step.hold !== 'number' || !Number.isFinite(step.hold) || step.hold <= 0 || step.hold > MAX_STEP_WAIT)) throw badStep(i, `hold is virtual ms above 0 and at most ${MAX_STEP_WAIT}`);
        return;
      case 'drag': {
        // X6: a drag from a target to an offset or another target, in a few moves over virtual time
        checkLocator(step.target, i);
        // from JSON `to` can be anything: what TypeScript calls impossible is still checked
        const to: { dx: number; dy: number } | StepLocator | null | undefined = step.to;
        if (typeof to !== 'object' || to === null) throw badStep(i, 'drag needs `to`: an offset { dx, dy } or a target');
        const px = (v: unknown): boolean => typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= MAX_DRAG_PX;
        const offset = `a drag offset is { dx, dy }, each a number of CSS px from -${MAX_DRAG_PX} to ${MAX_DRAG_PX}`;
        if ('dx' in to) {
          if (!px(to.dx) || !('dy' in to) || !px(to.dy)) throw badStep(i, offset);
        } else if ('dy' in to) throw badStep(i, offset);
        else checkLocator(to, i);
        if (step.moves !== undefined && (typeof step.moves !== 'number' || !Number.isInteger(step.moves) || step.moves < 1 || step.moves > MAX_DRAG_MOVES)) throw badStep(i, `moves is a whole number from 1 to ${MAX_DRAG_MOVES}`);
        if (step.duration !== undefined && (typeof step.duration !== 'number' || !Number.isFinite(step.duration) || step.duration < 0 || step.duration > MAX_STEP_WAIT)) throw badStep(i, `duration is virtual ms from 0 to ${MAX_STEP_WAIT}`);
        return;
      }
      case 'leave':
      case 'wait':
        return;
      default: {
        // a script from JSON can hold anything: what TypeScript calls impossible is still checked
        const given: { action?: unknown } = step;
        throw badStep(i, `unknown action ${JSON.stringify(given.action)}`);
      }
    }
  });
}

/**
 * Where a locator searches and facts are collected: the page's whole body, not only `#root`, so what a component
 * portals to `document.body` (a dialog, a menu, a listbox, a tooltip) can be reached and is compared. The sandboxed
 * page holds nothing but the component under test, and every framework's page is searched the same way.
 */
const SCOPE = 'body';

/** Every element a locator matches on a page, searched the way a step searches (exported for auto-steps' confirmation). */
export function locate(page: Page, loc: StepLocator): Locator {
  const root = page.locator(SCOPE);
  if ('role' in loc) {
    const role = ROLES.find((r) => r === loc.role);
    if (!role) throw new StepError('failed', `${JSON.stringify(loc.role)} is not an ARIA role`);
    return root.getByRole(role, loc.name === undefined ? {} : { name: loc.name, exact: true });
  }
  if ('text' in loc) return root.getByText(loc.text, { exact: true });
  return root.locator(loc.selector);
}

/**
 * The one element the locator matches, now (no waiting for it to appear: the page is on a stopped clock). A target
 * that matches more than one element is an error: which of them a step acted on could differ between frameworks.
 */
async function find(page: Page, loc: StepLocator, alive: () => void): Promise<Locator> {
  const all = locate(page, loc);
  let count: number;
  try {
    count = await all.count();
  } catch (error) {
    alive();
    throw new StepError('failed', `the ${describeLocator(loc)} could not be searched for: ${firstLine(error)}`);
  }
  alive();
  if (!count) throw new StepError('missing', `the ${describeLocator(loc)} matched nothing`);
  if (count > 1) throw new StepError('failed', `the ${describeLocator(loc)} matched ${count} elements; a target names exactly one`);
  return all;
}

/** The centre of an element in viewport coordinates, scrolled into view first when it is outside the viewport. */
async function centre(el: Locator, loc: StepLocator, alive: () => void): Promise<{ x: number; y: number }> {
  const box = await el.evaluate(
    (node) => {
      const outside = (r: DOMRect): boolean => r.bottom <= 0 || r.right <= 0 || r.top >= innerHeight || r.left >= innerWidth;
      if (outside(node.getBoundingClientRect())) node.scrollIntoView({ block: 'center', inline: 'center' });
      const r = node.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2, width: r.width, height: r.height };
    },
    undefined,
    { timeout: LOCATOR_TIMEOUT },
  );
  alive();
  if (box.width <= 0 || box.height <= 0) throw new StepError('missing', `the ${describeLocator(loc)} has no box to point at`);
  return { x: box.x, y: box.y };
}

function firstLine(error: unknown): string {
  return (error instanceof Error ? error.message : String(error)).split('\n')[0] ?? '';
}

/** Focuses the element (with `caret`: an input's caret at the end, or its text selected) and says how much text it holds. */
async function focusOn(el: Locator, caret: 'end' | 'select' | null, alive: () => void): Promise<number> {
  const length = await el.evaluate(
    (node, where) => {
      if (node instanceof HTMLElement || node instanceof SVGElement) node.focus();
      if (where && (node instanceof HTMLInputElement || node instanceof HTMLTextAreaElement)) {
        try {
          if (where === 'select') node.select();
          else node.setSelectionRange(node.value.length, node.value.length);
        } catch {
          // an input type without a selection (email, number): the caret stays where focus put it
        }
        return node.value.length;
      }
      return 0;
    },
    caret,
    { timeout: LOCATOR_TIMEOUT },
  );
  alive();
  return length;
}

/** Lets `ms` pass on the page's clock: the sandbox's virtual clock when it has one, else real time in the page. */
async function holdFor(page: Page, ms: number): Promise<void> {
  await page.evaluate(
    (m) => (window.__morphClock ? window.__morphClock.advance(m).then(() => undefined) : new Promise<void>((resolve) => setTimeout(resolve, m))),
    ms,
  );
}

/** Carries out one step's action on a page (not its wait or its shot). A failure is a StepError; a stopped run rethrows. */
export async function performStep(page: Page, step: VerifyStep, alive: () => void): Promise<void> {
  const then = async <T>(action: Promise<T>): Promise<T> => {
    let value: T;
    try {
      value = await action;
    } catch (error) {
      alive();
      if (error instanceof StepError) throw error;
      throw new StepError('failed', `the ${step.action} failed: ${firstLine(error)}`);
    }
    alive();
    return value;
  };
  switch (step.action) {
    case 'click':
    case 'hover': {
      const el = await find(page, step.target, alive);
      const at = await then(centre(el, step.target, alive));
      await then(page.mouse.move(at.x, at.y));
      if (step.action === 'click') {
        await then(page.mouse.down());
        await then(page.mouse.up());
      }
      return;
    }
    case 'leave':
      await then(page.mouse.move(0, 0));
      return;
    case 'focus': {
      const el = await find(page, step.target, alive);
      await then(focusOn(el, null, alive));
      return;
    }
    case 'type': {
      const el = await find(page, step.target, alive);
      const length = await then(focusOn(el, step.clear ? 'select' : 'end', alive));
      if (step.clear && length > 0) await then(page.keyboard.press('Backspace'));
      await then(page.keyboard.type(step.text));
      return;
    }
    case 'right-click': {
      const el = await find(page, step.target, alive);
      const at = await then(centre(el, step.target, alive));
      await then(page.mouse.move(at.x, at.y));
      await then(page.mouse.down({ button: 'right' }));
      await then(page.mouse.up({ button: 'right' }));
      return;
    }
    case 'press': {
      if (step.target) await then(focusOn(await find(page, step.target, alive), null, alive));
      if (step.hold === undefined) {
        await then(page.keyboard.press(step.key));
        return;
      }
      // held: modifiers and the key go down, the hold passes on the page's clock (virtual in verify's sandbox, so
      // timers the key-down started run while the key is down), then they come up in reverse order
      const keys = [...step.key].length === 1 ? [step.key] : step.key.split('+');
      for (const key of keys) await then(page.keyboard.down(key));
      await then(holdFor(page, step.hold));
      for (const key of [...keys].reverse()) await then(page.keyboard.up(key));
      return;
    }
    case 'drag': {
      // X6: real input through the browser: press on the target's centre, move in even steps with virtual time between
      // them (so velocity, inertia and timers see a hand's pace), release where the drag ends
      const el = await find(page, step.target, alive);
      const from = await then(centre(el, step.target, alive));
      const to = 'dx' in step.to ? { x: from.x + step.to.dx, y: from.y + step.to.dy } : await then(centre(await find(page, step.to, alive), step.to, alive));
      const moves = step.moves ?? DRAG_MOVES;
      const pause = (step.duration ?? DRAG_MS) / moves;
      await then(page.mouse.move(from.x, from.y));
      await then(page.mouse.down());
      for (let k = 1; k <= moves; k++) {
        if (pause > 0) await then(holdFor(page, pause));
        await then(page.mouse.move(from.x + ((to.x - from.x) * k) / moves, from.y + ((to.y - from.y) * k) / moves));
      }
      await then(page.mouse.up());
      return;
    }
    case 'wait':
      return;
  }
}

/** One fact per line: `[fact, value]`, in document order. */
export type StepFacts = [string, string][];

/**
 * The framework-neutral DOM state of the component after a step: each element's ARIA and `data-state` state, form
 * values and checked states, disabled controls, and what has focus, each keyed by the element's role and accessible
 * name (its `aria-label`, `aria-labelledby` text, `<label>` text, placeholder, or rendered text content), over the
 * page's whole body so portalled content counts. Generated ids and classes never appear, so React and every target
 * describe the same element the same way.
 */
export async function collectFacts(page: Page, alive: () => void): Promise<StepFacts> {
  const facts = await page.evaluate(({ attributes, scope }) => {
    const out: [string, string][] = [];
    const root = document.querySelector(scope);
    if (!root) return out;
    const squash = (s: string | null | undefined): string => (s ?? '').replace(/\s+/g, ' ').trim().slice(0, 60);
    const roleOf = (el: Element): string => {
      const explicit = el.getAttribute('role')?.trim();
      if (explicit) return explicit.split(/\s+/)[0] ?? explicit;
      if (el instanceof HTMLInputElement) {
        const t = el.type;
        if (t === 'checkbox' || t === 'radio') return t;
        if (t === 'range') return 'slider';
        if (t === 'search') return 'searchbox';
        if (t === 'number') return 'spinbutton';
        if (t === 'button' || t === 'submit' || t === 'reset' || t === 'image') return 'button';
        return 'textbox';
      }
      if (el instanceof HTMLTextAreaElement) return 'textbox';
      if (el instanceof HTMLSelectElement) return el.multiple || el.size > 1 ? 'listbox' : 'combobox';
      if (el instanceof HTMLAnchorElement && el.hasAttribute('href')) return 'link';
      const tag = el.tagName.toLowerCase();
      if (tag === 'button') return 'button';
      if (/^h[1-6]$/.test(tag)) return 'heading';
      return tag;
    };
    // An element's rendered text: its text content without the text nobody meets, neither on screen nor through a
    // screen reader: a subtree that is `display: none` (the `hidden` attribute, unless a style shows it again),
    // `content-visibility: hidden` (`hidden="until-found"`), `aria-hidden="true"`, the content of a closed <details>
    // after its summary, and a text node whose element is `visibility: hidden` (inherited, so a visible child of a
    // hidden parent still counts). Text is joined exactly as textContent joins it, so an element with no such text
    // gets the name it always had. An element that is itself not rendered (a hidden label an aria-labelledby points
    // at) is named by all of its text, as the accessible name computation and innerText both do.
    const renderedText = (el: Element): string => {
      if (!el.getClientRects().length) return el.textContent ?? '';
      let text = '';
      const walk = (node: Node): void => {
        let summarySeen = false;
        const closed = node instanceof HTMLDetailsElement && !node.open;
        for (const child of node.childNodes) {
          if (child instanceof Text) {
            const parent = child.parentElement;
            if (!closed && parent && getComputedStyle(parent).visibility === 'visible') text += child.data;
            continue;
          }
          if (!(child instanceof Element)) continue;
          if (closed) {
            // a closed <details> renders its first <summary> only
            if (summarySeen || child.tagName.toLowerCase() !== 'summary') continue;
            summarySeen = true;
          }
          if (child.getAttribute('aria-hidden') === 'true') continue;
          const style = getComputedStyle(child);
          if (style.display === 'none' || style.getPropertyValue('content-visibility') === 'hidden') continue;
          walk(child);
        }
      };
      walk(el);
      return text;
    };
    const nameOf = (el: Element): string => {
      const label = el.getAttribute('aria-label');
      if (label?.trim()) return squash(label);
      const by = el.getAttribute('aria-labelledby');
      if (by) {
        const text = by
          .split(/\s+/)
          .map((id) => {
            const target = document.getElementById(id);
            return target ? renderedText(target) : '';
          })
          .join(' ');
        if (text.trim()) return squash(text);
      }
      if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement) {
        const labels = el.labels ? [...el.labels].map((l) => renderedText(l)).join(' ') : '';
        if (labels.trim()) return squash(labels);
        return el instanceof HTMLSelectElement ? '' : squash(el.placeholder);
      }
      return squash(renderedText(el));
    };
    const seen = new Map<string, number>();
    const keyOf = (el: Element): string => {
      const base = `${roleOf(el)} "${nameOf(el)}"`;
      const n = (seen.get(base) ?? 0) + 1;
      seen.set(base, n);
      return n === 1 ? base : `${base} #${n}`;
    };
    for (const el of root.querySelectorAll('*')) {
      // not rendered (display: none, or inside it): not part of what a user or a screen reader meets
      if (!el.getClientRects().length) continue;
      const own: [string, string][] = [];
      for (const a of attributes) {
        const v = el.getAttribute(a);
        if (v !== null) own.push([a, v]);
      }
      if (el instanceof HTMLInputElement && (el.type === 'checkbox' || el.type === 'radio')) own.push(['checked', String(el.checked)]);
      else if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement) own.push(['value', el.value]);
      if ((el instanceof HTMLButtonElement || el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement) && el.disabled) own.push(['disabled', 'true']);
      if (!own.length) continue;
      const key = keyOf(el);
      for (const [a, v] of own) out.push([`${key} ${a}`, v]);
    }
    const active = document.activeElement;
    out.push(['focus', !active || active === document.body ? 'nothing' : root.contains(active) ? `${roleOf(active)} "${nameOf(active)}"` : 'something outside the component']);
    return out;
  }, { attributes: STATE_ATTRIBUTES, scope: SCOPE });
  alive();
  return facts;
}

/**
 * What the component shows, for the gate: its rendered text (without whitespace, which frameworks join differently and
 * no pixel shows) and the boxes of the icons it draws (its rendered SVGs), where the shots are then compared box by box
 * (runner: contentCheck). A wrong icon, a missing badge or a wrong digit changes these where it changes only a few dozen
 * pixels of the page, which a whole-page score cannot see; text a framework places a fraction of a pixel off, or a knob
 * caught a frame later, changes neither. Two facts: `content text`, and `content icons` (`x,y,w,h;…`, React's is used).
 */
export async function collectContent(page: Page, alive: () => void): Promise<StepFacts> {
  const facts = await page.evaluate((scope) => {
    const root = document.querySelector(scope);
    if (!root) return [] as [string, string][];
    // the text on screen: without what is display: none or visibility: hidden (aria-hidden text is still seen), a
    // field's own text (React writes a controlled <textarea>'s value into its text as well, other frameworks only into
    // its value; the box shows the value either way), and text clipped to a pixel for screen readers only (libraries
    // differ in the copies they keep for them)
    let text = '';
    const SKIP = new Set(['textarea', 'script', 'style', 'template', 'noscript']);
    const walk = (node: Node): void => {
      for (const child of node.childNodes) {
        if (child instanceof Text) {
          const parent = child.parentElement;
          if (parent && getComputedStyle(parent).visibility === 'visible') text += child.data;
          continue;
        }
        if (!(child instanceof Element)) continue;
        if (SKIP.has(child.tagName.toLowerCase())) continue;
        const style = getComputedStyle(child);
        if (style.display === 'none' || style.getPropertyValue('content-visibility') === 'hidden') continue;
        const box = child.getBoundingClientRect();
        if ((box.width <= 1 || box.height <= 1) && (style.overflow === 'hidden' || style.clip !== 'auto' || style.clipPath !== 'none')) continue;
        walk(child);
      }
    };
    walk(root);
    // the boxes of the icons and marks it draws (each outermost rendered SVG of 16 px² or more, inside the viewport),
    // where the pixels are then compared box by box: one library draws an arrow as a polygon, another as a path, to the
    // same pixels, so the shapes' own code cannot be compared
    const icons: string[] = [];
    for (const svg of root.querySelectorAll('svg')) {
      if (svg.parentElement?.closest('svg')) continue;
      const b = svg.getBoundingClientRect();
      const x = Math.max(0, Math.round(b.left));
      const y = Math.max(0, Math.round(b.top));
      const w = Math.min(window.innerWidth, Math.round(b.right)) - x;
      const h = Math.min(window.innerHeight, Math.round(b.bottom)) - y;
      if (w * h < 16 || w <= 0 || h <= 0 || getComputedStyle(svg).visibility !== 'visible') continue;
      icons.push(`${x},${y},${w},${h}`);
    }
    return [
      ['content text', text.replace(/\s+/g, '')],
      ['content icons', icons.join(';')],
    ] as [string, string][];
  }, SCOPE);
  alive();
  return facts;
}

/** Where two content facts first differ, as a short excerpt of each (the values can be long). */
export function contentExcerpt(react: string, actual: string): { react: string; actual: string } {
  let i = 0;
  while (i < react.length && i < actual.length && react[i] === actual[i]) i++;
  const from = Math.max(0, i - 24);
  const cut = (s: string): string => `${from > 0 ? '…' : ''}${s.slice(from, i + 56)}${s.length > i + 56 ? '…' : ''}`;
  return { react: cut(react), actual: cut(actual) };
}

/**
 * The facts that differ between React and a target. Facts are matched by their key with whitespace taken out (one
 * framework keeps a space between a label and a count where another does not, which no pixel shows); values must be
 * equal exactly.
 */
export function diffFacts(react: StepFacts, actual: StepFacts): StepStateMismatch[] {
  const norm = (key: string): string => key.replace(/\s+/g, '');
  const theirs = new Map(actual.map(([k, v]) => [norm(k), { key: k, value: v }]));
  const ours = new Map(react.map(([k, v]) => [norm(k), { key: k, value: v }]));
  const out: StepStateMismatch[] = [];
  for (const [n, { key, value }] of ours) {
    const other = theirs.get(n);
    const focusValue = (v: string | undefined): string | undefined => (key === 'focus' && v !== undefined ? norm(v) : v);
    if (focusValue(other?.value) !== focusValue(value)) out.push({ fact: key, react: value, actual: other?.value ?? null });
  }
  for (const [n, { key, value }] of theirs) if (!ours.has(n)) out.push({ fact: key, react: null, actual: value });
  return out;
}

/** One line for a diagnostic: `aria-checked of switch "Email notifications" is "true" (React: "false")`. */
export function describeMismatches(list: StepStateMismatch[]): string {
  const shown = list.slice(0, 4).map((m) => `${m.fact} is ${m.actual === null ? 'missing' : JSON.stringify(m.actual)} (React: ${m.react === null ? 'missing' : JSON.stringify(m.react)})`);
  return `${shown.join('; ')}${list.length > shown.length ? `; and ${list.length - shown.length} more` : ''}`;
}
