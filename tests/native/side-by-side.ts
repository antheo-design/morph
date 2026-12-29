import assert from 'node:assert/strict';
import { compile } from '../../src/index.js';
import { render, type NativeElement, type RenderOptions, type Screen } from '../../src/native-check/render/index.js';
import type { Diagnostic, EmittedFile } from '../../src/types.js';
import { ROLES, squeezed, WebPage, type Control } from './web-page.js';

/**
 * One component twice: as its author wrote it, on a page, and as Morph wrote it for a phone, in the render check. Both
 * are pressed and typed into with the same words, and after every step they must say the same thing in the same order,
 * have the same controls in the same states, and have called their props with the same values.
 */
export interface SideBySide {
  /** the output, and what the compiler said of it */
  files: EmittedFile[];
  diagnostics: Diagnostic[];
  status: string;
  screen: Screen;
  page: WebPage;
  press(name: string, role?: string): Promise<void>;
  type(field: string, text: string): Promise<void>;
  choose(field: string, option: string): Promise<void>;
  advance(ms: number): Promise<void>;
  /** the last calls of props, on both sides the same */
  calls: () => unknown[][];
  done(): Promise<void>;
}

export interface Together {
  component: string;
  props?: Record<string, unknown>;
  /** names of props that are functions: what they are called with is compared */
  spies?: string[];
  phone?: RenderOptions;
  /** what the phone may say in its console: a sentence to the developer that belongs to the output */
  notes?: RegExp;
  /** gives the page what it has not, before the component runs in it: what the network answers, say */
  ready?: Parameters<typeof WebPage.open>[3];
  /** the component is meant to throw, so what React writes to the console of that is no complaint */
  quiet?: boolean;
}

/** Converts a file with every pass and its types checked against the real packages. */
export async function converted(file: string): Promise<{ files: EmittedFile[]; diagnostics: Diagnostic[]; status: string }> {
  const before = process.env.MORPH_NATIVE;
  process.env.MORPH_NATIVE = 'next';
  try {
    const [target] = (await compile(file, { targets: ['react-native'] })).targets;
    assert.ok(target, `no result for ${file}`);
    return target;
  } finally {
    if (before === undefined) delete process.env.MORPH_NATIVE;
    else process.env.MORPH_NATIVE = before;
  }
}

export async function sideBySide(file: string, how: Together): Promise<SideBySide> {
  return standBeside(file, await converted(file), how);
}

/** The same with an output that is there already. */
export async function standBeside(file: string, { files, diagnostics, status }: Awaited<ReturnType<typeof converted>>, { component, props = {}, spies = [], phone: options = {}, notes, ready, quiet = false }: Together): Promise<SideBySide> {
  const calls = { page: [] as unknown[][], screen: [] as unknown[][] };
  const recording = (into: unknown[][]): Record<string, unknown> => Object.fromEntries(spies.map((name) => [name, (...args: unknown[]) => void into.push([name, ...args.map(plain)])]));
  const page = await WebPage.open(file, component, { ...props, ...recording(calls.page) }, ready);
  // a .jsx file is written as .tsx
  const bare = (path: string): string => path.replace(/\.[jt]sx$/, '');
  const entry = files.find((f) => /\.[jt]sx$/.test(f.path) && bare(f.path) === bare(file.replace(/\\/g, '/').split('/').at(-1) ?? ''))?.path;
  const screen = await render(files, { ...options, component, ...(entry ? { entry } : {}), props: { ...props, ...recording(calls.screen) } });

  const same = (after: string): void => {
    const web = page.seen();
    const wrong = misread(web.text, texts(screen.tree())) ?? unlike(web.controls.map(line), controls(page.isHeld ? all(screen.tree()).filter((e) => e.type === 'Modal') : screen.tree()).map(line));
    assert.equal(wrong, null, `${after}: ${wrong}\n${screen.print()}`);
    assert.deepEqual(calls.screen, calls.page, `the calls differ, ${after}`);
    assert.deepEqual(screen.calls.filter((c) => c.name === 'Linking.openURL').map((c) => c.args[0]), page.opened, `the links opened differ, ${after}`);
  };

  if (!quiet) assert.deepEqual(page.log, [], 'React complains of the component itself');
  // what was saved on the phone is read before the first drawing, and the effects of that drawing come after it
  await page.advance(0);
  await screen.advance(0);
  same('as it first stands');
  return {
    files, diagnostics, status, screen, page, calls: () => calls.page,
    async press(name, role) {
      await page.press(name, role);
      const at = elementCalled(screen, name, role);
      // words that are no control lie under what covers the screen while something is open
      const cover = at ? null : all(screen.tree()).find((e) => e.type === 'Pressable' && !e.text && !e.name && e.handlers.includes('onPressIn'));
      await screen.press(at ?? cover ?? name);
      same(`after a press on ${name}`);
    },
    async type(field, text) {
      await page.type(field, text);
      await screen.type(elementCalled(screen, field, 'textbox') ?? field, text);
      same(`after typing ${JSON.stringify(text)} into ${field}`);
    },
    async choose(field, option) {
      await page.choose(field, option);
      const at = elementCalled(screen, field);
      assert.ok(at, `no ${field} on\n${screen.print()}`);
      if (roleOf(at) === 'slider') await screen.fire(at, at.handlers.includes('onRNCSliderValueChange') ? 'onRNCSliderValueChange' : 'onChange', { value: Number(option), fromUser: true });
      else {
        await screen.press(at);
        const choices = all(screen.tree()).filter((e) => squeezed(e.text) === squeezed(option) && e.handlers.length > 0 && e.role !== 'combobox');
        assert.ok(choices.at(-1), `no choice ${option} on\n${screen.print()}`);
        await screen.press(choices.at(-1) as NativeElement);
        await page.advance(260);
      }
      same(`after choosing ${option} in ${field}`);
    },
    async advance(ms) {
      await page.advance(ms);
      await screen.advance(ms);
      same(`after ${ms} ms`);
    },
    async done() {
      if (!quiet) assert.deepEqual(page.log, [], 'React complains of the component itself');
      if (!quiet) assert.deepEqual(screen.log.filter((l) => (l.level === 'error' || l.level === 'warn') && !notes?.test(l.text)), [], 'the phone complains');
      await screen.unmount();
      await page.close();
    },
  };
}

/** Arguments as plain data: an event is an event, and nothing of either platform is in a report. */
function plain(value: unknown): unknown {
  if (typeof value === 'object' && value !== null && 'nativeEvent' in value) return '(event)';
  return value === undefined ? undefined : (JSON.parse(JSON.stringify(value)) as unknown);
}

const all = (elements: readonly (NativeElement | string)[]): NativeElement[] => elements.flatMap((e) => (typeof e === 'string' ? [] : [e, ...all(e.children)]));

function elementCalled(screen: Screen, name: string, role?: string): NativeElement | null {
  const found = all(screen.tree()).filter((e) => ROLES.has(roleOf(e)) && !/^(?:heading|img)$/.test(roleOf(e)) && (!role || roleOf(e) === role) && squeezed(e.name ?? '') === squeezed(name));
  return found[0] ?? null;
}

/** What each Text says, in the order they are drawn. */
function texts(elements: readonly (NativeElement | string)[]): string[] {
  return elements.flatMap((e) => (typeof e === 'string' ? [e] : e.type === 'Text' ? [e.text] : texts(e.children)));
}

const tidied = (text: string): string => text.replace(/ *\n */g, '\n');

/**
 * Where the phone says something else than the page, or null. White space inside a Text has to be the page's; between
 * two of them there is a gap on both sides, which is layout.
 */
export function misread(web: string, phone: readonly string[]): string | null {
  const wanted = tidied(web);
  let at = 0;
  const skip = (): void => {
    while (/\s/.test(wanted[at] ?? '')) at++;
  };
  for (const text of phone.map((t) => tidied(t).trim()).filter(Boolean)) {
    skip();
    if (!wanted.startsWith(text, at)) return `the phone says ${JSON.stringify(text)} where the page says ${JSON.stringify(wanted.slice(at, at + text.length + 20))}`;
    at += text.length;
  }
  skip();
  return at < wanted.length ? `the phone leaves out ${JSON.stringify(wanted.slice(at))}` : null;
}

/** The first control the phone has another way than the page, or null. */
function unlike(page: readonly string[], phone: readonly string[]): string | null {
  const at = page.findIndex((control, i) => control !== phone[i]);
  if (at < 0) return phone.length > page.length ? `the phone has ${phone[page.length]}, which the page has not` : null;
  return `where the page has ${page[at]}, the phone has ${phone[at] ?? 'nothing'}`;
}

/** The slider of the community package is told apart by the phone itself, so it carries no role. */
const roleOf = (element: NativeElement): string => (/Slider$/.test(element.type) ? 'slider' : element.role === 'searchbox' ? 'textbox' : (element.role ?? ''));

function controls(elements: readonly NativeElement[]): Control[] {
  return all(elements).flatMap((e) => {
    const role = roleOf(e);
    // a picture without words is passed over on both sides
    // the Modal around a dialog is the window it stands in
    if (!ROLES.has(role) || e.type === 'Modal' || e.props['aria-hidden'] === true || (role === 'img' && !e.name)) return [];
    // an alert is read out whole: a browser gives it no name of its own
    const control: Control = { role, name: role === 'alert' ? '' : squeezed(e.name ?? (role === 'heading' ? e.text : '')) };
    const placeholder = e.props['placeholder'];
    if (role === 'textbox' || role === 'progressbar') control.value = String(e.value ?? '');
    // the package leaves a value of 0 out
    if (role === 'slider') control.value = String(e.props['value'] ?? 0);
    if (role === 'combobox') control.value = e.text.trim();
    if (typeof placeholder === 'string' && placeholder) control.placeholder = placeholder;
    if (e.states.disabled) control.disabled = true;
    if (role === 'checkbox' || role === 'radio' || role === 'switch') control.checked = e.states.checked === true;
    if (e.states.selected !== undefined) control.selected = e.states.selected;
    // a phone tells whether the choices of a select are open; a page's own list tells nobody
    if (e.states.expanded !== undefined && role !== 'combobox') control.expanded = e.states.expanded;
    return [control];
  });
}

/** A control on one line, so that a difference reads like one. */
const line = ({ role, name, ...states }: Control): string => [role, JSON.stringify(name), ...Object.entries(states).sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => `${k}=${JSON.stringify(v)}`)].join(' ');
