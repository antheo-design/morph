import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { Clock } from '../../src/native-check/render/clock.js';
import { PACKAGE_ROOT } from '../helpers.js';

/**
 * A React component as its author wrote it, running in Node on happy-dom, a page with no layout and no paint. It is the
 * other side of a comparison with the phone (side-by-side.ts), so it is asked the same things: what is written, which
 * controls stand there in which state, and what a press or a key changes. Nothing of the compiler runs here.
 */

/** The folder with happy-dom in its node_modules, or null on a machine without one. */
const DOM_KIT = process.env.MORPH_DOM_KIT ?? null;
/** The folder with `@ui-sdk/react` in its node_modules, for the components on UI SDK. Its core comes from there too, so that there is one. */
const SDK_KIT = process.env.MORPH_UI_SDK_KIT ?? null;
/** The folder with React Native: a package that is the same on both sides (zustand) is taken from there when morph has it not. */
const PHONE_KIT = process.env.MORPH_NATIVE_KIT ?? null;
export const needsUiSdk = DOM_KIT && SDK_KIT ? {} : { skip: 'needs happy-dom and @ui-sdk/react: set MORPH_DOM_KIT and MORPH_UI_SDK_KIT to folders that have them in node_modules' };
export const needsPage = DOM_KIT ? {} : { skip: 'needs happy-dom: set MORPH_DOM_KIT to a folder that has it in node_modules' };

/** What a person can use or is told by its kind. Only what is said on both sides in the same words is compared. */
export interface Control {
  role: string;
  /** what it is called, white space left out: a phone joins the words of a button in its own way */
  name: string;
  value?: string;
  placeholder?: string;
  disabled?: true;
  checked?: boolean;
  selected?: boolean;
  expanded?: boolean;
}

export interface Seen {
  /** all that is written, in reading order, as a browser puts it on the lines */
  text: string;
  controls: Control[];
}

/** The parts of a page's window this file uses. happy-dom has no types here: it is not a package of morph. */
interface PageWindow extends Window {
  eval(code: string): unknown;
  Event: typeof Event;
  MouseEvent: typeof MouseEvent;
  KeyboardEvent: typeof KeyboardEvent;
  FocusEvent: typeof FocusEvent;
  Date: DateConstructor;
  happyDOM: { close(): Promise<void> };
  morphPage: { act(run: () => unknown): Promise<void>; show(module: Record<string, unknown>, component: string, props: Record<string, unknown>): Promise<void> };
  morphModules: Record<string, unknown>;
}

const RUNTIME = `
import * as React from 'react';
import * as jsx from 'react/jsx-runtime';
import * as dom from 'react-dom';
import { createRoot } from 'react-dom/client';
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
// React asks a channel for a turn of its own; the page here has none
globalThis.MessageChannel ??= class { constructor() { this.port1 = { onmessage: null }; this.port2 = { postMessage: () => queueMicrotask(() => this.port1.onmessage?.()) }; } };
globalThis.morphModules = { react: React, 'react/jsx-runtime': jsx, 'react-dom': dom };
const root = createRoot(document.body.appendChild(document.createElement('main')));
const act = (run) => React.act(async () => { await run(); });
globalThis.morphPage = { act, show: (module, component, props) => act(() => root.render(React.createElement(module[component], props))) };
`;

const defines = { 'process.env.NODE_ENV': '"development"' };
let runtime: Promise<string> | null = null;

/** React and its renderer in one script, made once for all pages. */
async function runtimeScript(): Promise<string> {
  const made = await build({ stdin: { contents: RUNTIME, loader: 'js', resolveDir: join(PACKAGE_ROOT, 'tests') }, bundle: true, write: false, format: 'iife', define: defines, logLevel: 'silent' });
  return made.outputFiles[0]?.text ?? '';
}

async function componentScript(file: string): Promise<string> {
  const made = await build({
    entryPoints: [file], bundle: true, write: false, format: 'cjs', jsx: 'automatic', define: defines, logLevel: 'silent',
    external: ['react', 'react/jsx-runtime', 'react-dom'], tsconfig: join(dirname(file), 'tsconfig.json'), outdir: 'out', nodePaths: [...(SDK_KIT ? [join(SDK_KIT, 'node_modules')] : []), join(PACKAGE_ROOT, 'node_modules'), ...(PHONE_KIT ? [join(PHONE_KIT, 'node_modules')] : [])],
  });
  const code = made.outputFiles.find((f) => f.path.endsWith('.js'))?.text ?? '';
  return `(function () { var module = { exports: {} }; (function (module, exports, require) {${code}\n})(module, module.exports, function (name) { return morphModules[name]; }); return module.exports; })()`;
}

export class WebPage {
  /** what the component did outside itself: links opened, and whatever a test records */
  readonly opened: string[] = [];
  private readonly clock = new Clock();

  /** `log`: what React or the component wrote to the console */
  private constructor(private readonly window: PageWindow, readonly log: string[]) {}

  /** `ready` gives the page what happy-dom has not, before the component runs in it. */
  static async open(file: string, component: string, props: Record<string, unknown> = {}, ready: (window: Window & typeof globalThis) => void = () => {}): Promise<WebPage> {
    const { Window } = (await import(pathToFileURL(createRequire(join(DOM_KIT ?? '', 'package.json')).resolve('happy-dom')).href)) as { Window: new (options: object) => PageWindow };
    const log: string[] = [];
    // a promise the component waits for (an answer of the network, a lazy part) ends outside of act here: that is this file's doing
    const say = (...args: unknown[]): void => void (/not wrapped in act\(|suspended resource finished loading/.test(String(args[0])) || log.push(args.map(String).join(' ')));
    const quiet = (): void => {};
    const window = new Window({
      url: 'https://app.example/', width: 390, height: 844, console: { log: quiet, info: quiet, debug: quiet, warn: say, error: say, timeStamp: quiet },
      settings: { enableJavaScriptEvaluation: true, suppressInsecureJavaScriptEnvironmentWarning: true, disableCSSFileLoading: true, navigation: { disableMainFrameNavigation: true } },
    });
    const page = new WebPage(window, log);
    page.setClock();
    ready(window as unknown as Window & typeof globalThis);
    window.document.addEventListener('click', (event) => {
      const link = (event.target as Element | null)?.closest('a[href]');
      if (link && !event.defaultPrevented) page.opened.push(link.getAttribute('href') ?? '');
      if (link) event.preventDefault();
    });
    window.eval(await (runtime ??= runtimeScript()));
    const module = window.eval(await componentScript(file)) as Record<string, unknown>;
    await window.morphPage.show(module, component, props);
    await page.act(() => {});
    return page;
  }

  /** The page's time stands still until it is moved, as the phone's does, and starts at the same moment. */
  private setClock(): void {
    const { clock, window } = this;
    const own = window as unknown as Record<string, unknown>;
    const later = (every: boolean) => (run: (...args: unknown[]) => void, ms = 0, ...args: unknown[]): number => clock.after(ms, () => run(...args), { every });
    own['setTimeout'] = later(false);
    own['setInterval'] = later(true);
    own['requestAnimationFrame'] = (run: (time: number) => void) => clock.frame(run);
    for (const name of ['clearTimeout', 'clearInterval', 'cancelAnimationFrame']) own[name] = (id: unknown) => clock.cancel(id);
    const start = clock.now();
    const { performance } = window;
    Object.defineProperty(own, 'performance', { configurable: true, value: new Proxy(performance, { get: (target, key) => { const value: unknown = key === 'now' ? () => clock.now() - start : Reflect.get(target, key); return typeof value === 'function' ? (value.bind(target) as unknown) : value; } }) });
    // happy-dom's own animations end by the time of the machine: without them Framer Motion moves by the frames above
    delete (window as unknown as { Element: { prototype: { animate?: unknown } } }).Element.prototype.animate;
    const Real = window.Date;
    own['Date'] = new Proxy(Real, {
      construct: (target, args) => Reflect.construct(target, args.length ? args : [clock.now()]) as object,
      get: (target, key) => (key === 'now' ? () => clock.now() : (Reflect.get(target, key) as unknown)),
    });
  }

  /** Does something, and waits for what answers at once: a request of the tests, a part loaded lazily. */
  private async act(run: () => unknown): Promise<void> {
    await this.window.morphPage.act(run);
    for (let turn = 0; turn < 3; turn++) await this.window.morphPage.act(() => new Promise((done) => setImmediate(done)));
  }

  async advance(ms: number): Promise<void> {
    await this.clock.advance(ms, (work) => this.act(work));
  }

  // ---- what stands there

  /** Whether a dialog hides all around it from a screen reader, as the window of a phone does by itself. */
  get isHeld(): boolean {
    return this.window.document.querySelector('[data-aria-hidden]') !== null;
  }

  seen(): Seen {
    return { text: written(this.window.document.body), controls: elementsOf(this.window.document).flatMap((e) => controlOf(e) ?? []) };
  }

  private find(name: string, role?: string): Element {
    return elementCalled(this.window.document, name, role);
  }

  // ---- what a person does

  async press(name: string, role?: string): Promise<void> {
    const at = this.find(name, role) as HTMLElement;
    const { MouseEvent } = this.window;
    // as long as the finger of the phone rests, and the same time until the next step, so that timers stand alike
    await this.act(() => {
      // the focus goes with the finger, to what takes it or to nothing, unless that is prevented
      if (!at.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }))) return;
      const target = at.closest<HTMLElement>('button, a, input, textarea, select, summary, label, [tabindex]');
      if (target && !(target as HTMLButtonElement).disabled && target.tagName !== 'LABEL') target.focus();
      else if (!target) (this.window.document.activeElement as HTMLElement | null)?.blur();
    });
    await this.advance(50);
    await this.act(() => {
      at.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true }));
      at.click();
    });
    await this.advance(80);
  }

  /** Key by key, with '\b' for Backspace and '\n' for Enter, which submits a form from a field of one line. */
  async type(name: string, text: string): Promise<void> {
    const field = this.find(name, 'textbox') as HTMLInputElement;
    const { KeyboardEvent, Event, MouseEvent } = this.window;
    await this.act(() => field.focus());
    for (const key of text) {
      const named = key === '\b' ? 'Backspace' : key === '\n' ? 'Enter' : key;
      await this.act(() => {
        const down = new KeyboardEvent('keydown', { key: named, bubbles: true, cancelable: true });
        field.dispatchEvent(down);
        if (down.defaultPrevented) return;
        if (key === '\n' && field.tagName === 'INPUT') {
          const submit = [...(field.form?.querySelectorAll<HTMLButtonElement>('button, input[type=submit]') ?? [])].find((b) => b.type === 'submit');
          if (submit) submit.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
          else field.form?.requestSubmit();
          return;
        }
        // a browser takes no letters into a field of numbers
        if (key !== '\b' && field.type === 'number' && !/[\d.eE+-]/.test(key)) return;
        if (key !== '\b' && field.maxLength >= 0 && field.value.length >= field.maxLength) return;
        const after = key === '\b' ? field.value.slice(0, -1) : field.value + key;
        if (after === field.value) return;
        setValue(field, after);
        field.dispatchEvent(new Event('input', { bubbles: true }));
      });
      await this.act(() => field.dispatchEvent(new KeyboardEvent('keyup', { key: named, bubbles: true })));
    }
  }

  /** Chooses an entry of a list, or a place on a slider. */
  async choose(name: string, to: string): Promise<void> {
    const field = this.find(name) as HTMLSelectElement | HTMLInputElement;
    const value = field.tagName === 'SELECT' ? [...(field as HTMLSelectElement).options].find((o) => o.textContent === to)?.value : to;
    if (value === undefined) throw new Error(`${name} has no option ${to}`);
    await this.act(() => {
      setValue(field, value);
      field.dispatchEvent(new this.window.Event('input', { bubbles: true }));
      field.dispatchEvent(new this.window.Event('change', { bubbles: true }));
    });
  }

  async close(): Promise<void> {
    await this.window.happyDOM.close();
  }
}

const elementsOf = (document: Document): Element[] => [...document.body.querySelectorAll('*')].filter(shown);

/** The control with this name, or the innermost element with this text. */
export function elementCalled(document: Document, name: string, role?: string): Element {
  const all = elementsOf(document);
  const named = all.filter((e) => {
    const control = controlOf(e);
    return control && PRESSED.has(control.role) && (!role || control.role === role) && control.name === squeezed(name);
  });
  const found = named.length ? named : all.filter((e) => squeezed(written(e)) === squeezed(name) || e.getAttribute('placeholder') === name);
  const [only] = named.length ? named : found.filter((e) => !found.some((other) => other !== e && e.contains(other)));
  if (!only) throw new Error(`nothing on the page is called ${JSON.stringify(name)}:\n${document.body.innerHTML}`);
  return only;
}

/** React listens to an input through its own setter, so a value typed by hand goes past it, as a browser's does. */
export function setValue(field: HTMLInputElement | HTMLSelectElement, value: string): void {
  let proto = Object.getPrototypeOf(field) as object | null;
  while (proto && !Object.getOwnPropertyDescriptor(proto, 'value')?.set) proto = Object.getPrototypeOf(proto) as object | null;
  Object.getOwnPropertyDescriptor(proto ?? {}, 'value')?.set?.call(field, value);
}

const DISPLAY = new Set(['hidden', 'block', 'inline', 'inline-block', 'flex', 'inline-flex', 'grid', 'inline-grid', 'contents', 'table']);

/** Whether the browser of a phone, 390 points wide, puts an element on the screen: the only rules of style read here. */
function shown(element: Element): boolean {
  for (let at: Element | null = element; at; at = at.parentElement) {
    if (/^(?:SCRIPT|STYLE|TEMPLATE|OPTION|OPTGROUP|HEAD)$/.test(at.tagName) || at.hasAttribute('hidden') || (at as HTMLElement).style?.display === 'none') return false;
    if (at.classList && [...at.classList].filter((c) => DISPLAY.has(c)).at(-1) === 'hidden') return false;
    const parent = at.parentElement;
    if (parent?.tagName === 'DETAILS' && !parent.hasAttribute('open') && at.tagName !== 'SUMMARY') return false;
    if (at.tagName === 'DIALOG' && !at.hasAttribute('open')) return false;
  }
  return true;
}

const pre = (element: Element | null): boolean => element?.closest('pre, textarea, .whitespace-pre, .whitespace-pre-wrap, .whitespace-pre-line') != null;

const chosen = ({ options, selectedIndex }: HTMLSelectElement): string => options[selectedIndex]?.textContent ?? '';

/** The words of an element. White space is what a browser leaves of it. */
export function written(element: Element): string {
  const parts = (node: Node): string => {
    if (node.nodeType === 3) return pre(node.parentElement) ? (node.textContent ?? '') : (node.textContent ?? '').replace(/[ \t\n]+/g, ' ');
    if (node.nodeType !== 1 || !shown(node as Element)) return '';
    const at = node as Element;
    if (at.tagName === 'BR') return '\n';
    if (at.tagName === 'SELECT') return chosen(at as HTMLSelectElement);
    if (at.tagName === 'TEXTAREA' || at.tagName === 'svg' || at.tagName === 'PROGRESS') return '';
    const inside = [...at.childNodes].map(parts).join('');
    if (at.tagName === 'SUMMARY' && !/(?:^|\s)(?:list-none|flex|inline-flex|grid)(?:\s|$)/.test(at.className)) return `${at.parentElement?.hasAttribute('open') ? '\u25be' : '\u25b8'} ${inside}`;
    const list = at.tagName === 'LI' ? (at.parentElement?.className ?? '') : '';
    if (/\blist-disc\b/.test(list)) return `\u2022 ${inside}`;
    if (/\blist-decimal\b/.test(list)) return `${[...(at.parentElement?.children ?? [])].indexOf(at) + 1}. ${inside}`;
    return at.tagName === 'Q' ? `“${inside}”` : inside;
  };
  return parts(element);
}

export const squeezed = (text: string): string => text.replace(/\s+/g, '');

const TAG_ROLES: Record<string, string> = { BUTTON: 'button', SUMMARY: 'button', SELECT: 'combobox', TEXTAREA: 'textbox', PROGRESS: 'progressbar', H1: 'heading', H2: 'heading', H3: 'heading', H4: 'heading', H5: 'heading', H6: 'heading', DIALOG: 'dialog' };
const INPUT_ROLES: Record<string, string> = { checkbox: 'checkbox', radio: 'radio', range: 'slider', button: 'button', submit: 'button', hidden: '' };
/** The roles that are compared: those both a page and a phone tell of. */
export const ROLES: ReadonlySet<string> = new Set(['button', 'link', 'textbox', 'combobox', 'checkbox', 'radio', 'slider', 'switch', 'tab', 'progressbar', 'img', 'heading', 'dialog', 'alert', 'tablist', 'radiogroup']);
const PRESSED = new Set(['button', 'link', 'textbox', 'combobox', 'checkbox', 'radio', 'slider', 'switch', 'tab']);

function roleOf(element: Element): string {
  const own = element.getAttribute('role');
  if (own) return own === 'searchbox' ? 'textbox' : own;
  if (element.tagName === 'A') return element.hasAttribute('href') ? 'link' : '';
  if (element.tagName === 'IMG') return element.getAttribute('alt') ? 'img' : '';
  if (element.tagName === 'INPUT') return INPUT_ROLES[(element as HTMLInputElement).type] ?? 'textbox';
  return TAG_ROLES[element.tagName] ?? '';
}

/** The roles a browser names by the words inside; the others have a name only when they are given one. */
const NAMED_BY_WORDS: ReadonlySet<string> = new Set(['button', 'link', 'heading', 'checkbox', 'radio', 'switch', 'tab']);

function nameOf(element: Element): string {
  const label = element.getAttribute('aria-label');
  if (label) return label;
  const by = element.getAttribute('aria-labelledby');
  if (by) return by.split(/\s+/).map((id) => element.ownerDocument.getElementById(id)?.textContent ?? '').join(' ');
  if (element.tagName === 'IMG') return element.getAttribute('alt') ?? '';
  const labels = [...((element as HTMLInputElement).labels ?? [])];
  // the entry a list shows is its value, not a part of what it is called
  if (labels.length) return labels.map((l) => { const own = l.cloneNode(true) as Element; for (const list of own.querySelectorAll('select')) list.remove(); return written(own); }).join(' ');
  if (!NAMED_BY_WORDS.has(roleOf(element))) return element.getAttribute('title') ?? '';
  const said = (node: Node): string => (node.nodeType === 3 ? (node.textContent ?? '') : node.nodeType === 1 && (node as Element).getAttribute('aria-hidden') !== 'true' && shown(node as Element) ? (node as Element).getAttribute('aria-label') ?? ((node as Element).tagName === 'IMG' ? ((node as Element).getAttribute('alt') ?? '') : [...node.childNodes].map(said).join('')) : '');
  return said(element);
}

function controlOf(element: Element): Control | null {
  const role = roleOf(element);
  if (!ROLES.has(role) || element.closest('[aria-hidden=true]')) return null;
  const control: Control = { role, name: squeezed(nameOf(element)) };
  const field = element as HTMLInputElement;
  if (role === 'textbox') {
    control.value = field.value;
    if (field.placeholder) control.placeholder = field.placeholder;
  }
  if (role === 'slider') control.value = field.value;
  if (role === 'progressbar') control.value = element.getAttribute('aria-valuenow') ?? element.getAttribute('value') ?? '';
  if (role === 'combobox') control.value = chosen(element as HTMLSelectElement);
  if (field.disabled === true || element.getAttribute('aria-disabled') === 'true') control.disabled = true;
  if (role === 'checkbox' || role === 'radio' || role === 'switch') control.checked = element.tagName === 'INPUT' ? field.checked : element.getAttribute('aria-checked') === 'true';
  // a phone has one word for the three: selected
  const selected = element.getAttribute('aria-selected') ?? element.getAttribute('aria-pressed') ?? element.getAttribute('aria-current');
  if (selected) control.selected = selected !== 'false';
  const expanded = element.getAttribute('aria-expanded') ?? (element.tagName === 'SUMMARY' ? String(element.parentElement?.hasAttribute('open') ?? false) : null);
  if (expanded) control.expanded = expanded === 'true';
  return control;
}
