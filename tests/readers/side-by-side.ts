import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import type { FormUnit } from '../../src/form/types.js';
import { elementCalled, setValue } from '../native/web-page.js';
import { cleanPage, clock, openPage } from './page.js';
import { rebuild } from './rebuild.js';

/**
 * Runs a component as it was written and as it was read, does the same things to both, and says where they part. What is
 * compared after every action is the whole page and every call the component made to a function it was given.
 */
export interface Run {
  /** what was done, what the page held after it, and what was called */
  log: { did: string; page: string; calls: string[] }[];
}

export interface Difference {
  did: string;
  written: string;
  read: string;
}

type Values = Record<string, unknown>;
type Component = unknown;

/** packages/morph, wherever this file was compiled to: what is built here finds React from there. */
export const PACKAGE = above(dirname(fileURLToPath(import.meta.url)));
function above(dir: string): string {
  return existsSync(join(dir, 'package.json')) || dirname(dir) === dir ? dir : above(dirname(dir));
}

const OUT = join(PACKAGE, `.test-build-side-${process.pid}`);
process.on('exit', () => rmSync(OUT, { recursive: true, force: true }));
let count = 0;

/** A file's exports, once from its own text and once from the form. Files it imports are the same ones for both. */
export async function load(code: string, file: string, unit: FormUnit | null, alias: Record<string, string> = {}): Promise<Values> {
  await openPage();
  mkdirSync(OUT, { recursive: true });
  const outfile = join(OUT, `m${count++}.mjs`);
  await build({
    stdin: { contents: unit ? rebuild(unit) : code, loader: 'tsx', resolveDir: dirname(resolve(file)), sourcefile: file },
    outfile,
    bundle: true,
    format: 'esm',
    platform: 'node',
    jsx: 'automatic',
    logLevel: 'silent',
    alias,
    loader: { '.css': 'empty', '.svg': 'dataurl', '.png': 'dataurl', '.jpg': 'dataurl', '.webp': 'dataurl', '.glsl': 'text' },
    // one React and one animation library for everything, found from this package; the rest is built in, so it finds them too
    plugins: [{ name: 'shared', setup: (b) => void b.onResolve({ filter: /^(react|react-dom|framer-motion|motion|lucide-react)(\/|$)/ }, (a) => ({ path: a.path, external: true })) }],
  });
  return (await import(pathToFileURL(outfile).href)) as Values;
}

/** For looking at what was made of a form. */
export function writeRebuilt(unit: FormUnit, to: string): void {
  writeFileSync(to, rebuild(unit));
}

/** What a person does, by the names on the page: presses, words typed key by key ('\b' is Backspace, '\n' Enter), an option chosen, a wait. */
export type Step = readonly ['press', string, string?] | readonly ['type', string, string] | readonly ['choose', string, string] | readonly ['wait', number];

const TOUCHABLE = 'button, a, input, textarea, select, label, li, form, [role], [tabindex], [contenteditable], canvas';
const KEYS = ['ArrowDown', 'Enter', 'ArrowRight', ' ', 'Home', 'Escape', 'ArrowUp', 'End', 'Tab', 'a', 'Backspace', 'ArrowLeft', 'Delete'];

/**
 * Renders a component and goes through the page doing something to every part of it that can be used, `actions` times, or
 * takes the steps that `actions` lists.
 * `settle`: how long an animation is waited for after each, where two libraries play it in frames of their own. `later` is
 * what its parent gives it after that, one set of props at a time, each followed by as many actions again: what a component
 * keeps, and what it works out again, only shows when its props change. `isDrawnFirst`: what an action changed is drawn
 * before the time goes on, as on a page; where steps are listed it is.
 */
export async function play(component: Component, props: Values, actions: number | readonly Step[] = 40, settle = 400, later: readonly Values[] = [], isDrawnFirst = typeof actions !== 'number'): Promise<Run> {
  const w = await openPage();
  await useUpShortIds();
  cleanPage();
  const { createElement, act } = await import('react');
  const { createRoot } = await import('react-dom/client');
  const calls: string[] = [];
  const log: Run['log'] = [];
  let given: Values = {};
  const give = (more: Values): void => {
    given = { ...given, ...Object.fromEntries(Object.entries(more).map(([name, v]) => [name, v === CALLED ? (...a: unknown[]) => void calls.push(`${name}(${a.map(said).join(', ')})`) : v])) };
    root.render(createElement(component as never, given as never));
  };
  const errors: string[] = [];
  const root = createRoot(document.body.appendChild(document.createElement('main')), { onUncaughtError: (e) => void errors.push(String(e)), onCaughtError: (e) => void errors.push(String(e)), onRecoverableError: () => {} });
  const quiet = [console.error, console.warn, console.log] as const;
  console.error = console.warn = console.log = () => {};
  const after = async (did: string, run: () => void): Promise<void> => {
    try {
      await act(async () => {
        run();
        if (!isDrawnFirst) await clock.flow(120);
      });
      if (isDrawnFirst) await act(() => clock.flow(120));
      // React draws what a timer changed when `act` ends, so the wait is made of short ones
      for (let left = settle; left > 0; left -= 100) await act(() => clock.flow(Math.min(left, 100)));
    } catch (e) {
      errors.push(...(e instanceof AggregateError ? e.errors : [e]).map(String));
    }
    log.push({ did, page: `${pageText()}${errors.splice(0).map((e) => `\nerror ${e}`).join('')}`, calls: calls.splice(0) });
  };
  try {
    const under = new Set<Element>();
    const event = (type: string, kind: 'Event' | 'MouseEvent' | 'PointerEvent' | 'KeyboardEvent' | 'FocusEvent' | 'InputEvent', more: object = {}): Event => new (w as unknown as Record<string, new (t: string, o: object) => Event>)[kind]!(type, { bubbles: true, cancelable: true, ...more });
    const use = async (i: number): Promise<boolean> => {
      const all = [...document.body.querySelectorAll(TOUCHABLE)];
      const el = all[(i * 5 + Math.floor(i / 7)) % (all.length || 1)] as HTMLElement | undefined;
      if (!el) return false;
      const name = `${el.tagName.toLowerCase()} ${all.indexOf(el)}`;
      const field = el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT';
      await after(`press ${name}`, () => {
        const at = { clientX: 12, clientY: 8, pointerId: 1, button: 0, buttons: 1 };
        el.dispatchEvent(event('pointerover', 'PointerEvent', at));
        el.dispatchEvent(event('mouseover', 'MouseEvent', at));
        // a browser tells every element the pointer comes into of it; React works it out from mouseover
        const into: Element[] = [];
        for (let up: Element | null = el; up && !under.has(up); up = up.parentElement) into.unshift(up);
        for (const up of into) for (const [type, kind] of [['pointerenter', 'PointerEvent'], ['mouseenter', 'MouseEvent']] as const) up.dispatchEvent(event(type, kind, { ...at, bubbles: false }));
        into.forEach((up) => under.add(up));
        el.dispatchEvent(event('pointerdown', 'PointerEvent', at));
        el.dispatchEvent(event('mousedown', 'MouseEvent', at));
        el.focus?.();
        el.dispatchEvent(event('pointermove', 'PointerEvent', { ...at, clientX: 60, clientY: 20 }));
        el.dispatchEvent(event('pointerup', 'PointerEvent', { ...at, buttons: 0 }));
        el.dispatchEvent(event('mouseup', 'MouseEvent', { ...at, buttons: 0 }));
        el.click?.();
      });
      if (field) {
        await after(`type into ${name}`, () => {
          const kind = (el as HTMLInputElement).type;
          if (kind === 'checkbox' || kind === 'radio' || kind === 'file') return;
          const text = el.tagName === 'SELECT' ? ((el as HTMLSelectElement).options[i % ((el as HTMLSelectElement).options.length || 1)]?.value ?? '') : kind === 'range' || kind === 'number' ? String(3 + i) : `ab${i}`;
          // React watches the property, so the value has to go in under it
          const own = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el) as object, 'value');
          own?.set?.call(el, text);
          el.dispatchEvent(event(el.tagName === 'SELECT' ? 'change' : 'input', 'Event'));
        });
      }
      const key = KEYS[i % KEYS.length]!;
      await after(`${key} on ${name}`, () => {
        const target = document.activeElement && document.activeElement !== document.body ? document.activeElement : el;
        target.dispatchEvent(event('keydown', 'KeyboardEvent', { key, code: key }));
        target.dispatchEvent(event('keyup', 'KeyboardEvent', { key, code: key }));
      });
      if (i % 4 === 3) {
        await after(`leave ${name}`, () => {
          el.dispatchEvent(event('pointerout', 'PointerEvent', { relatedTarget: document.body }));
          el.dispatchEvent(event('mouseout', 'MouseEvent', { relatedTarget: document.body }));
          for (let up: Element | null = el; up; up = up.parentElement) {
            if (!under.delete(up)) continue;
            for (const [type, kind] of [['pointerleave', 'PointerEvent'], ['mouseleave', 'MouseEvent']] as const) up.dispatchEvent(event(type, kind, { bubbles: false, relatedTarget: document.body }));
          }
          el.blur?.();
        });
      }
      return true;
    };
    const pressed = (el: HTMLElement): void => {
      const at = { clientX: 12, clientY: 8, pointerId: 1, button: 0, buttons: 1 };
      el.dispatchEvent(event('pointerdown', 'PointerEvent', at));
      if (el.dispatchEvent(event('mousedown', 'MouseEvent', at))) {
        const taken = el.closest<HTMLElement>('button, a, input, textarea, select, summary, label, [tabindex]');
        if (!taken) (document.activeElement as HTMLElement | null)?.blur();
        else if (taken.tagName !== 'LABEL' && !(taken as HTMLButtonElement).disabled) taken.focus();
      }
      el.dispatchEvent(event('pointerup', 'PointerEvent', { ...at, buttons: 0 }));
      el.dispatchEvent(event('mouseup', 'MouseEvent', { ...at, buttons: 0 }));
      el.click();
    };
    const typed = (field: HTMLInputElement, key: string): void => {
      const named = key === '\b' ? 'Backspace' : key === '\n' ? 'Enter' : key;
      if (field.dispatchEvent(event('keydown', 'KeyboardEvent', { key: named }))) {
        if (key === '\n' && field.tagName === 'INPUT') {
          const submit = [...(field.form?.querySelectorAll<HTMLButtonElement>('button, input[type=submit]') ?? [])].find((b) => b.type === 'submit');
          if (submit) submit.click();
          else field.form?.requestSubmit();
        } else {
          const text = key === '\b' ? field.value.slice(0, -1) : field.value + key;
          const refused = key !== '\b' && ((field.type === 'number' && !/[\d.eE+-]/.test(key)) || (field.maxLength >= 0 && field.value.length >= field.maxLength));
          if (!refused && text !== field.value) {
            setValue(field, text);
            field.dispatchEvent(event('input', 'InputEvent', { data: key === '\b' ? null : key, inputType: key === '\b' ? 'deleteContentBackward' : 'insertText' }));
          }
        }
      }
      field.dispatchEvent(event('keyup', 'KeyboardEvent', { key: named }));
    };
    // an effect that sets the next timer runs when what the last one changed is drawn, so the time goes by in short pieces
    const waited = async (did: string, ms: number): Promise<void> => {
      for (let left = ms; left > 0; left -= 50) await act(() => clock.flow(Math.min(left, 50)));
      await after(did, () => {});
    };
    const take = async (step: Step): Promise<void> => {
      if (step[0] === 'wait') return waited(`wait ${step[1]}`, step[1]);
      const [kind, name, more] = step;
      const did = [kind, name, ...(more ? [JSON.stringify(more)] : [])].join(' ');
      let at: HTMLElement;
      try {
        at = elementCalled(document, name, kind === 'type' ? 'textbox' : kind === 'press' ? more : undefined) as HTMLElement;
      } catch {
        return after(`${did}, which is not there`, () => {});
      }
      if (kind === 'press') return after(did, () => pressed(at));
      if (kind === 'type') {
        await after(`to ${name}`, () => at.focus());
        // what is typed into is looked for again before each key, as somebody who types does: it may be another element now
        for (const [i, key] of [...(more ?? '')].entries()) await after(`${did}, key ${i + 1}`, () => typed((at.isConnected ? at : elementCalled(document, name, 'textbox')) as HTMLInputElement, key));
        return;
      }
      const field = at as HTMLSelectElement | HTMLInputElement;
      const value = field.tagName === 'SELECT' ? [...(field as HTMLSelectElement).options].find((o) => o.textContent === more)?.value : more;
      await after(did, () => {
        setValue(field, value ?? '');
        field.dispatchEvent(event('input', 'Event'));
        field.dispatchEvent(event('change', 'Event'));
      });
    };
    for (const [turn, more] of [props, ...later].entries()) {
      await after(turn ? `other props ${turn}` : 'render', () => give(more));
      if (typeof actions !== 'number') for (const step of actions) await take(step);
      else for (let i = 0; i < actions; i++) if (!(await use(i))) break;
    }
    if (isDrawnFirst) await waited('time passes', 4000);
    else await after('time passes', () => clock.pass(4000));
    await after('unmount', () => root.unmount());
  } finally {
    [console.error, console.warn, console.log] = quiet;
  }
  return { log };
}

/** Stands for a function given as a prop: every call to it is written down. */
export const CALLED = Symbol('called');

/**
 * React numbers its ids over the life of the process, and code cuts them up (`id.replace(/:/g, '')`), so both runs have to
 * see numbers that can be told from other text. This uses up the short ones: what is left has at least four digits.
 */
const SHORT_IDS = 33_000;
let longIds = false;
async function useUpShortIds(): Promise<void> {
  if (longIds) return;
  longIds = true;
  const { createElement, useId, act } = await import('react');
  const { createRoot } = await import('react-dom/client');
  const root = createRoot(document.createElement('div'));
  const Many = (): null => {
    for (let i = 0; i < SHORT_IDS; i++) useId();
    return null;
  };
  await act(async () => root.render(createElement(Many)));
  await act(async () => root.unmount());
}

/** The whole page as text, with React's ids counted from the first one in it. */
function pageText(): string {
  const ids = new Map<string, string>();
  const where = document.activeElement && document.activeElement !== document.body ? `\nfocus ${document.activeElement.tagName} ${[...document.body.querySelectorAll('*')].indexOf(document.activeElement)}` : '';
  const fields = [...document.body.querySelectorAll('input, textarea, select')].map((f) => `${(f as HTMLInputElement).value}/${(f as HTMLInputElement).checked}`).join(' ');
  const html = `${document.body.innerHTML}\n${document.body.getAttribute('style') ?? ''}\nfields ${fields}${where}`;
  return html.replace(/r_?(1[0-9a-v]{3})/g, (_, id: string) => {
    if (!ids.has(id)) ids.set(id, `#id${ids.size}`);
    return ids.get(id)!;
  });
}

function said(value: unknown): string {
  if (typeof value === 'function') return 'function';
  if (value && typeof value === 'object') {
    // (React's own event and the browser's, which the other frameworks hand on)
    if ('nativeEvent' in value || 'composedPath' in value) return `event ${String((value as { type?: unknown }).type)}`;
    if ('nodeType' in value) return `element ${String((value as { nodeName?: unknown }).nodeName)}`;
    if (value instanceof Date) return `date ${value.getTime()}`;
    if (value instanceof Map || value instanceof Set) return `${value.constructor.name} ${said([...value])}`;
    if (Array.isArray(value)) return `[${value.map(said).join(', ')}]`;
    if (Object.getPrototypeOf(value) === Object.prototype) return `{ ${Object.entries(value).map(([k, v]) => `${k}: ${said(v)}`).join(', ')} }`;
    return Object.prototype.toString.call(value);
  }
  return typeof value === 'string' ? JSON.stringify(value) : String(value);
}

/** The first action after which the two are not the same, or null. */
export function firstDifference(written: Run, read: Run): Difference | null {
  for (let i = 0; i < Math.max(written.log.length, read.log.length); i++) {
    const [a, b] = [written.log[i], read.log[i]];
    const did = a?.did ?? b?.did ?? '';
    if (a?.did !== b?.did) return { did, written: a?.did ?? 'nothing', read: b?.did ?? 'nothing' };
    if (a!.page !== b!.page) return { did, ...around(a!.page, b!.page) };
    if (a!.calls.join('\n') !== b!.calls.join('\n')) return { did, written: `calls ${a!.calls.join(', ')}`, read: `calls ${b!.calls.join(', ')}` };
  }
  return null;
}

/** Both texts from a little before they part. */
function around(a: string, b: string): { written: string; read: string } {
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  const from = Math.max(0, i - 120);
  return { written: a.slice(from, i + 160), read: b.slice(from, i + 160) };
}
