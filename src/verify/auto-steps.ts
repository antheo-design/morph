import type { Page } from 'playwright-core';
import type { StepLocator, VerifyStep } from '../types.js';
import { MorphError } from '../utils/errors.js';
import { compare } from './diff.js';
import { MAX_STEPS, MAX_STEP_WAIT, StepError, collectFacts, describeLocator, diffFacts, locate, performStep, type StepFacts } from './steps.js';

/**
 * `verify --auto-steps` (v0.2 M1): the script is discovered on the React page alone, then handed to the ordinary steps
 * runner unchanged, so a discovered step is compared exactly as a hand-written one (whole shot, changed region, DOM
 * facts, in every target). Discovery only chooses which steps to run; it never judges a target.
 *
 * Deterministic: the React page runs on the sandbox's virtual clock with seeded random numbers, candidates are taken in
 * a fixed order (controls revealed by the last kept step first, at most REVEALED_PER_STEP of them, then every control in
 * document order of `document.body`, each control's actions in a fixed order), and nothing reads real time, so the same
 * component gives the same steps on every run.
 */

/** Steps discovered when `autoSteps` gives no `maxSteps`. */
export const DEFAULT_AUTO_STEPS = 12;
/** Newly revealed controls (a menu's items, a dialog's buttons) explored right after the step that revealed them. */
const REVEALED_PER_STEP = 2;
/** Candidates actually carried out, per kept step allowed: bounds the time discovery takes. */
const ATTEMPTS_PER_STEP = 3;
/** After an action, the page is shot every SETTLE_PROBE_MS once `stepMs` has passed until two shots agree, up to SETTLE_CAP_MS. */
const SETTLE_PROBE_MS = 100;
const SETTLE_CAP_MS = 2000;
/** A role and name longer than this is not used as a locator (the name would be a paragraph). */
const MAX_NAME = 80;

/** The roles discovery acts on, and the tags that carry them natively. */
export const AUTO_ROLES = ['switch', 'checkbox', 'radio', 'tab', 'button', 'combobox', 'textbox', 'searchbox', 'spinbutton', 'slider', 'menuitem', 'menuitemcheckbox', 'menuitemradio', 'option', 'summary'] as const;
export type AutoRole = (typeof AUTO_ROLES)[number];

/** The attributes a discovered selector may name: what the component's own markup says, never a generated one. */
export const SELECTOR_ATTRIBUTES = ['type', 'role', 'name', 'placeholder', 'aria-label'] as const;

/** One visible, enabled control as the scan of the React page sees it. */
export interface ScannedControl {
  /** its place in the scan (the page keeps the element under this index, to confirm a locator names it) */
  index: number;
  role: AutoRole;
  /** the accessible name as the scan computes it (a locator is confirmed by Playwright, never trusted) */
  name: string;
  /** its rendered text, whitespace collapsed */
  text: string;
  tag: string;
  /** the semantic attributes it carries (SELECTOR_ATTRIBUTES only) */
  attrs: Partial<Record<(typeof SELECTOR_ATTRIBUTES)[number], string>>;
  /** 1-based place among its parent's children of the same tag */
  nth: number;
  /** the parent's tag and semantic attributes, for a selector that needs one more level */
  parent: { tag: string; attrs: Partial<Record<(typeof SELECTOR_ATTRIBUTES)[number], string>>; nth: number } | null;
  /** an <input>'s type ('' otherwise) */
  inputType: string;
  /** a <select> element (keyboard changes its value; a click opens a native popup no screenshot shows) */
  nativeSelect: boolean;
  /** a stable key for the control across scans: its role and its tag path with :nth-of-type (not its name, which a step may change: "Show advanced" becomes "Hide advanced") */
  key: string;
}

/** What a candidate does to a control. */
export type AutoAction = 'click' | 'space' | 'arrow-right' | 'arrow-down' | 'type';

/** The actions tried on a control, in this order. */
export function actionsFor(c: Pick<ScannedControl, 'role' | 'nativeSelect'>): AutoAction[] {
  if (c.nativeSelect) return ['arrow-down'];
  switch (c.role) {
    case 'switch':
    case 'checkbox':
      return ['click', 'space'];
    case 'tab':
      return ['click', 'arrow-right'];
    case 'slider':
      return ['arrow-right'];
    case 'textbox':
    case 'searchbox':
    case 'spinbutton':
      return ['type'];
    default:
      return ['click'];
  }
}

/** The text typed into a field: a value its type accepts, the same on every run. */
export function textFor(c: Pick<ScannedControl, 'role' | 'inputType'>): string {
  if (c.role === 'spinbutton' || c.inputType === 'number') return '7';
  if (c.inputType === 'email') return 'ada@example.com';
  if (c.inputType === 'url') return 'https://example.com';
  if (c.inputType === 'tel') return '5550100';
  return 'Morph';
}

/** A value that a framework or a hook generated (React's useId, Vue's data-v, Svelte's hash, Angular's _ng), never written by hand. */
export function looksGenerated(value: string): boolean {
  return /[:«»]/.test(value) || /^(?:v-|data-v-|svelte-|_ng|ng-|radix-|headlessui-|react-aria)/i.test(value) || /\b[0-9a-f]{8,}\b/i.test(value);
}

/**
 * Whether a selector names only what the component's own markup says: tags, `:nth-of-type`, `>` and the attributes in
 * SELECTOR_ATTRIBUTES, with no class, no id, no framework attribute and no generated value.
 */
export function isNeutralSelector(selector: string): boolean {
  const values: string[] = [];
  const bare = selector.replace(/"(?:[^"\\]|\\.)*"/g, (m) => {
    values.push(m.slice(1, -1));
    return '""';
  });
  if (/[.#,~+*]|::?(?!nth-of-type\()/.test(bare.replace(/:nth-of-type\(\d+\)/g, ''))) return false;
  if (/data-v-|svelte-|_ng|ng-/.test(bare)) return false;
  for (const m of bare.matchAll(/\[([^\]=]*)(=""|\])/g)) {
    const name = (m[1] ?? '').trim();
    if (!SELECTOR_ATTRIBUTES.some((a) => a === name)) return false;
  }
  if (values.some((v) => looksGenerated(v))) return false;
  // what is left between attributes: tag names, :nth-of-type, child combinators and spaces
  return /^[a-z][a-z0-9-]*(?:\[[^\]]*\]|:nth-of-type\(\d+\))*(?:\s*>\s*[a-z][a-z0-9-]*(?:\[[^\]]*\]|:nth-of-type\(\d+\))*)*$/.test(bare.trim());
}

function quote(value: string): string {
  return `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

function semantic(tag: string, attrs: ScannedControl['attrs']): string {
  let out = tag;
  for (const a of SELECTOR_ATTRIBUTES) {
    const v = attrs[a];
    if (v === undefined || looksGenerated(v)) continue;
    out += `[${a}=${quote(v)}]`;
  }
  return out;
}

/**
 * The locators to try for a control, most readable first: its role and name, its role alone (an unnamed control), its
 * exact text, then a selector of tag and semantic attributes, with `:nth-of-type`, then under its parent. Each is
 * confirmed on the React page before it is used; every selector here passes isNeutralSelector.
 */
export function proposeLocators(c: ScannedControl): StepLocator[] {
  const out: StepLocator[] = [];
  if (c.role !== 'summary') {
    if (c.name && c.name.length <= MAX_NAME) out.push({ role: c.role, name: c.name });
    else if (!c.name) out.push({ role: c.role });
  }
  if (c.text && c.text.length <= MAX_NAME) out.push({ text: c.text });
  const base = semantic(c.tag, c.attrs);
  const own = `${base}:nth-of-type(${c.nth})`;
  const selectors = [base, own];
  if (c.parent) selectors.push(`${semantic(c.parent.tag, c.parent.attrs)}:nth-of-type(${c.parent.nth}) > ${own}`);
  for (const s of selectors) if (isNeutralSelector(s)) out.push({ selector: s });
  return out;
}

/** The step a candidate is: its action on its target, waiting `wait` virtual ms after it. */
export function stepFor(action: AutoAction, target: StepLocator, c: Pick<ScannedControl, 'role' | 'inputType'>, wait: number): VerifyStep {
  const what = 'role' in target && target.name !== undefined ? `${target.role} ${JSON.stringify(target.name)}` : describeLocator(target);
  switch (action) {
    case 'click':
      return { name: `click ${what}`, action: 'click', target, wait };
    case 'space':
      return { name: `Space on ${what}`, action: 'press', key: 'Space', target, wait };
    case 'arrow-right':
      return { name: `ArrowRight on ${what}`, action: 'press', key: 'ArrowRight', target, wait };
    case 'arrow-down':
      return { name: `ArrowDown on ${what}`, action: 'press', key: 'ArrowDown', target, wait };
    case 'type':
      return { name: `type into ${what}`, action: 'type', target, text: textFor(c), clear: true, wait };
  }
}

/** `autoSteps` as a number of steps: 12 by default, a whole number from 1 to MAX_STEPS when given. */
export function resolveMaxSteps(auto: boolean | { maxSteps?: number } | undefined): number {
  if (auto === undefined || auto === false) return 0;
  if (auto === true) return DEFAULT_AUTO_STEPS;
  if (typeof auto !== 'object' || auto === null) throw new MorphError('bad-step', 'autoSteps is true or { maxSteps }');
  const n = auto.maxSteps;
  if (n === undefined) return DEFAULT_AUTO_STEPS;
  if (typeof n !== 'number' || !Number.isInteger(n) || n < 1 || n > MAX_STEPS) throw new MorphError('bad-step', `autoSteps.maxSteps is a whole number from 1 to ${MAX_STEPS}, not ${JSON.stringify(n)}`);
  return n;
}

/** Gives every step a name no earlier step has (`click tab "One"`, then `click tab "One" #2`). */
export function uniqueName(name: string, used: Set<string>): string {
  let out = name;
  for (let n = 2; used.has(out); n++) out = `${name} #${n}`;
  used.add(out);
  return out;
}

declare global {
  interface Window {
    /** auto-steps: the elements of the last scan, by index (the discovery page only) */
    __morphAutoScan?: Element[];
  }
}

/**
 * Scans the page for visible, enabled controls discovery can act on, in document order over `document.body` (the
 * component's root and what it portals), and keeps them on `window.__morphAutoScan` by index.
 */
function scan(page: Page): Promise<ScannedControl[]> {
  return page.evaluate(
    ({ roles, attributes }) => {
      const squash = (s: string | null | undefined): string => (s ?? '').replace(/\s+/g, ' ').trim();
      const query = ['button', 'input', 'select', 'textarea', 'summary', ...roles.map((r) => `[role="${r}"]`)].join(',');
      const roleOf = (el: Element): string => {
        const explicit = el.getAttribute('role')?.trim().split(/\s+/)[0];
        if (explicit) return explicit;
        if (el instanceof HTMLInputElement) {
          const t = el.type;
          if (t === 'checkbox' || t === 'radio') return t;
          if (t === 'range') return 'slider';
          if (t === 'search') return 'searchbox';
          if (t === 'number') return 'spinbutton';
          if (t === 'button' || t === 'submit' || t === 'reset' || t === 'image') return 'button';
          if (t === 'hidden' || t === 'file' || t === 'color' || t === 'date' || t === 'time' || t === 'datetime-local' || t === 'month' || t === 'week') return '';
          return 'textbox';
        }
        if (el instanceof HTMLTextAreaElement) return 'textbox';
        if (el instanceof HTMLSelectElement) return el.multiple || el.size > 1 ? '' : 'combobox';
        const tag = el.tagName.toLowerCase();
        if (tag === 'button') return 'button';
        if (tag === 'summary') return 'summary';
        return '';
      };
      const nameOf = (el: Element): string => {
        const label = el.getAttribute('aria-label');
        if (label?.trim()) return squash(label);
        const by = el.getAttribute('aria-labelledby');
        if (by) {
          const text = by
            .split(/\s+/)
            .map((id) => document.getElementById(id)?.textContent ?? '')
            .join(' ');
          if (text.trim()) return squash(text);
        }
        if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement) {
          const labels = el.labels ? [...el.labels].map((l) => l.textContent ?? '').join(' ') : '';
          if (labels.trim()) return squash(labels);
          if (el instanceof HTMLSelectElement) return '';
          return squash(el.placeholder);
        }
        return squash(el.textContent);
      };
      const attrsOf = (el: Element): Record<string, string> => {
        const out: Record<string, string> = {};
        for (const a of attributes) {
          const v = el.getAttribute(a);
          if (v !== null && v !== '') out[a] = v;
        }
        return out;
      };
      const nthOf = (el: Element): number => {
        let n = 1;
        for (let s = el.previousElementSibling; s; s = s.previousElementSibling) if (s.tagName === el.tagName) n++;
        return n;
      };
      const pathOf = (el: Element): string => {
        const parts: string[] = [];
        for (let e: Element | null = el; e && e !== document.body; e = e.parentElement) parts.push(`${e.tagName.toLowerCase()}:${nthOf(e)}`);
        return parts.reverse().join('>');
      };
      const usable = (el: Element): boolean => {
        if (!(el instanceof HTMLElement)) return false;
        if (el.closest('[inert],[aria-hidden="true"]')) return false;
        if (el.getAttribute('aria-disabled') === 'true') return false;
        if ((el instanceof HTMLButtonElement || el instanceof HTMLInputElement || el instanceof HTMLSelectElement || el instanceof HTMLTextAreaElement) && el.disabled) return false;
        if ((el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) && el.readOnly) return false;
        // a submit button inside a form would submit it: the page's own handler decides what that does, not a step
        if ((el instanceof HTMLButtonElement || el instanceof HTMLInputElement) && el.form && el.type === 'submit') return false;
        const style = getComputedStyle(el);
        if (style.visibility !== 'visible' || style.pointerEvents === 'none') return false;
        const r = el.getBoundingClientRect();
        if (r.width < 1 || r.height < 1) return false;
        // what a pointer at its centre would hit is the control itself (not an overlay over it)
        const x = r.left + r.width / 2;
        const y = r.top + r.height / 2;
        // wholly outside the viewport: a step scrolls it into view first (in every framework alike), so no hit test
        // here; partly inside with its centre outside: a step would point outside the page, so it is left alone
        if (x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) return r.bottom <= 0 || r.right <= 0 || r.top >= innerHeight || r.left >= innerWidth;
        const hit = document.elementFromPoint(x, y);
        // a native control's own label can sit over it (a styled checkbox or switch): a click on it still reaches it
        return !!hit && (hit === el || el.contains(hit) || (el instanceof HTMLInputElement && [...(el.labels ?? [])].some((l) => l === hit || l.contains(hit))));
      };
      const found: Element[] = [];
      const out: ScannedControl[] = [];
      for (const el of document.body.querySelectorAll(query)) {
        const role = roleOf(el);
        if (!roles.some((r) => r === role) || !usable(el)) continue;
        // a control nested in another control is reached through the outer one (a button inside an option)
        if (found.some((f) => f.contains(el))) continue;
        const parent = el.parentElement && el.parentElement !== document.body ? el.parentElement : null;
        const name = nameOf(el);
        const index = found.length;
        found.push(el);
        out.push({
          index,
          role: role as ScannedControl['role'],
          name,
          text: squash(el.textContent),
          tag: el.tagName.toLowerCase(),
          attrs: attrsOf(el),
          nth: nthOf(el),
          parent: parent ? { tag: parent.tagName.toLowerCase(), attrs: attrsOf(parent), nth: nthOf(parent) } : null,
          inputType: el instanceof HTMLInputElement ? el.type : '',
          nativeSelect: el instanceof HTMLSelectElement,
          key: `${role}|${pathOf(el)}`,
        });
      }
      window.__morphAutoScan = found;
      return out;
    },
    { roles: [...AUTO_ROLES], attributes: [...SELECTOR_ATTRIBUTES] },
  );
}

/**
 * The first proposed locator that matches exactly one element on the page, and that element is the control (or, for a
 * click, something inside it: exact text matches the innermost element holding it). Null when none does.
 */
async function confirmLocator(page: Page, c: ScannedControl, action: AutoAction, alive: () => void): Promise<StepLocator | null> {
  for (const loc of proposeLocators(c)) {
    let ok = false;
    try {
      const all = locate(page, loc);
      if ((await all.count()) === 1) {
        const where = await all.evaluate((el, i) => {
          const want = window.__morphAutoScan?.[i];
          return !want ? 'gone' : el === want ? 'same' : want.contains(el) ? 'inside' : 'other';
        }, c.index);
        ok = where === 'same' || (where === 'inside' && action === 'click');
      }
    } catch (error) {
      // a selector Playwright cannot parse is not a locator; anything else is the run's own failure
      alive();
      if (!(error instanceof StepError) && !/selector|parse/i.test(error instanceof Error ? error.message : String(error))) throw error;
    }
    alive();
    if (ok) return loc;
  }
  return null;
}

/** A discovery page: the React component rendered and settled on the sandbox's clock, and its page errors so far. */
export interface DiscoveryPage {
  page: Page;
  errors: string[];
}

export interface DiscoverOptions {
  /** the most steps to keep */
  maxSteps: number;
  /** virtual ms stepped after each action before its first shot (verify's stepMs) */
  stepMs: number;
  width: number;
  height: number;
  alive: () => void;
}

export interface Discovery {
  steps: VerifyStep[];
  /** candidates carried out (kept or not) */
  attempts: number;
  /** the page kept moving with nothing done: change was judged on the DOM facts alone */
  animated: boolean;
}

interface Candidate {
  key: string;
  action: AutoAction | 'escape';
}

/**
 * Discovers a script on a React page that has rendered and settled: tries each candidate on the live page, keeps it
 * only when it ran cleanly (no step error, no new page error) and changed the render (pixels) or the DOM facts, and
 * gives it the virtual wait after which React's render stopped moving. Kept steps accumulate on the same page, exactly
 * as the steps runner later replays them from a fresh one.
 */
export async function discoverSteps(dp: DiscoveryPage, options: DiscoverOptions): Promise<Discovery> {
  const { page } = dp;
  const { alive, maxSteps, stepMs, width, height } = options;
  const shoot = async (): Promise<Buffer> => {
    const png = await page.screenshot({ clip: { x: 0, y: 0, width, height }, animations: 'allow', caret: 'hide' });
    alive();
    return png;
  };
  const advance = async (ms: number): Promise<void> => {
    await page.evaluate((m) => window.__morphClock?.advance(m) ?? Promise.resolve(0), ms);
    alive();
  };
  const same = (a: Buffer, b: Buffer): boolean => compare(a, b).diffPixels === 0;

  let shot = await shoot();
  let facts: StepFacts = await collectFacts(page, alive);
  // a page that moves on its own (a loop, a ticker) cannot show a step's change in pixels: facts decide there
  await advance(stepMs);
  const idle = await shoot();
  const animated = !same(shot, idle);
  shot = idle;
  facts = await collectFacts(page, alive);

  const steps: VerifyStep[] = [];
  const names = new Set<string>();
  const tried = new Set<string>();
  const seen = new Set<string>();
  let priority: Candidate[] = [];
  let attempts = 0;
  const maxAttempts = maxSteps * ATTEMPTS_PER_STEP;
  let controls = await scan(page);
  alive();
  for (const c of controls) seen.add(c.key);

  for (let guard = 0; steps.length < maxSteps && attempts < maxAttempts && guard < maxAttempts * 4; guard++) {
    // the next candidate: a revealed control first, else the first control in document order with an untried action
    let next: { candidate: Candidate; control: ScannedControl | null } | null = null;
    while (priority.length && !next) {
      const p = priority.shift();
      if (!p) break;
      const id = `${p.key}|${p.action}`;
      if (tried.has(id)) continue;
      const control = p.action === 'escape' ? null : (controls.find((c) => c.key === p.key) ?? null);
      if (p.action !== 'escape' && !control) continue;
      next = { candidate: p, control };
    }
    if (!next) {
      for (const c of controls) {
        const action = actionsFor(c).find((a) => !tried.has(`${c.key}|${a}`));
        if (action) {
          next = { candidate: { key: c.key, action }, control: c };
          break;
        }
      }
    }
    if (!next) break;
    const { candidate, control } = next;
    tried.add(`${candidate.key}|${candidate.action}`);

    let step: VerifyStep;
    if (candidate.action === 'escape' || !control) step = { name: 'Escape', action: 'press', key: 'Escape', wait: stepMs };
    else {
      const target = await confirmLocator(page, control, candidate.action, alive);
      if (!target) continue;
      step = stepFor(candidate.action, target, control, stepMs);
    }

    attempts++;
    const errorsBefore = dp.errors.length;
    let failed = false;
    try {
      await performStep(page, step, alive);
    } catch (error) {
      alive();
      if (!(error instanceof StepError)) throw error;
      failed = true;
    }
    // the wait: stepMs, then longer while React's render is still moving (a spring, a transition), up to the cap
    // (`waited` is every virtual ms stepped since the action, the last probe included, so the replay's timeline is
    // discovery's)
    let waited = stepMs;
    await advance(stepMs);
    let after = await shoot();
    if (!animated) {
      while (waited + SETTLE_PROBE_MS <= SETTLE_CAP_MS) {
        await advance(SETTLE_PROBE_MS);
        waited += SETTLE_PROBE_MS;
        const later = await shoot();
        const settled = same(after, later);
        after = later;
        if (settled) break;
      }
    }
    const afterFacts = await collectFacts(page, alive);
    const changed = (!animated && !same(shot, after)) || diffFacts(facts, afterFacts).length > 0;
    const clean = !failed && dp.errors.length === errorsBefore;
    shot = after;
    facts = afterFacts;
    if (!clean) {
      // a step that changed the page but not cleanly leaves a state no script can reach: stop here
      if (changed) break;
      continue;
    }
    if (!changed) continue;
    steps.push({ ...step, name: uniqueName(step.name, names), wait: Math.min(waited, MAX_STEP_WAIT) });

    controls = await scan(page);
    alive();
    const revealed = controls.filter((c) => !seen.has(c.key));
    for (const c of controls) seen.add(c.key);
    if (revealed.length) {
      // explore what the step revealed (a menu, a dialog, a panel) before anything else, then try Escape to close it
      const first: Candidate[] = revealed.slice(0, REVEALED_PER_STEP).map((c) => ({ key: c.key, action: actionsFor(c)[0] ?? 'click' }));
      priority = [...first, { key: `escape after ${steps.length}`, action: 'escape' }, ...priority];
    }
  }
  return { steps, attempts, animated };
}
