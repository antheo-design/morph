import { parse } from '@babel/parser';
import * as t from '@babel/types';
import type { FormEvent, FormNode, FormUnit } from '../../../form/types.js';
import type { Names } from './names.js';

type Element = Extract<FormNode, { kind: 'element' }>;

/**
 * Small functions written into the file for what another framework does by itself and React has no word for. Only the ones a file
 * uses are written, once, below its components. They work in React 18 and 19: a ref clears up when it is called with null, which
 * both do, and gives no function back, which only 19 would call.
 */
export const SOURCES = {
  toText: `
/** A value as the page shows it: nothing for null, lists and plain objects as JSON. */
function toText(value: unknown): string {
  if (value === null || value === undefined) return '';
  const plain = typeof value === 'object' && (Array.isArray(value) || value.toString === Object.prototype.toString);
  return plain ? JSON.stringify(value, inText, 2) : String(value);
}`,
  inText: `
/** What JSON has no form for: maps, sets, and objects that say themselves what they are. */
function inText(_key: string, value: unknown): unknown {
  if (value instanceof Map) return { [\`Map(\${value.size})\`]: Object.fromEntries([...value].map(([k, v]) => [\`\${String(k)} =>\`, v])) };
  if (value instanceof Set) return { [\`Set(\${value.size})\`]: [...value] };
  const own = typeof value === 'object' && value !== null && !Array.isArray(value) && Object.prototype.toString.call(value) !== '[object Object]';
  return own ? String(value) : value;
}`,
  classes: `
type ClassValue = string | number | boolean | null | undefined | ClassValue[] | { [name: string]: unknown };
/** Class names from strings, lists and \`{ name: isOn }\`. */
function classes(...values: ClassValue[]): string {
  return values
    .flatMap((value) => {
      if (!value || value === true) return [];
      if (Array.isArray(value)) return classes(...value);
      return typeof value === 'object' ? Object.keys(value).filter((name) => value[name]) : String(value);
    })
    .filter(Boolean)
    .join(' ');
}`,
  styles: `
type StyleValue = string | CSSProperties | null | undefined | false | StyleValue[];
/** One style from CSS text, objects and lists; the later one wins. */
function styles(...values: StyleValue[]): CSSProperties {
  return Object.assign({}, ...values.map((value) => (Array.isArray(value) ? styles(...value) : typeof value === 'string' ? fromCss(value) : value || {})));
}`,
  fromCss: `
/** \`font-size: 12px\` as \`{ fontSize: '12px' }\`. */
function fromCss(text: string): CSSProperties {
  const pairs = text
    .replace(/\\/\\*[^]*?\\*\\//g, '')
    .split(/;(?![^(]*\\))/)
    .map((part) => part.split(/:([^]+)/))
    .filter((pair) => pair.length > 1)
    .map(([name = '', value = '']) => [name.trim(), value.trim()]);
  return Object.fromEntries(pairs.map(([name = '', value]) => [name.startsWith('--') ? name : name.replace(/-([a-z])/g, (_, letter: string) => letter.toUpperCase()), value]));
}`,
  mergeProps: `
/** Several sets of props as one: class names join, styles merge, handlers of one event all run, of anything else the last one counts. */
function mergeProps<T extends object>(first: T, ...more: (Record<string, any> | null | undefined)[]): T {
  const all: Record<string, any> = { ...first };
  for (const [name, value] of more.flatMap((props) => Object.entries(props ?? {}))) {
    const before = all[name];
    if (name === 'className') all[name] = classes(before, value);
    else if (name === 'style') all[name] = { ...before, ...value };
    else if (/^on[A-Z]/.test(name) && before && value) {
      all[name] = (...args: unknown[]) => {
        before(...args);
        value(...args);
      };
    } else all[name] = value;
  }
  return all as T;
}`,
  reactProps: `
/** Attributes and handlers under the names React has for them: \`class\` as className, \`onKeydown\` as onKeyDown. */
function reactProps(given: Record<string, any> | null | undefined): Record<string, any> {
  const names = 'htmlFor tabIndex readOnly maxLength minLength autoComplete autoFocus contentEditable spellCheck noValidate autoPlay playsInline colSpan rowSpan inputMode'.split(' ');
  return Object.fromEntries(
    Object.entries(given ?? {}).map(([name, value]) => {
      if (name === 'class') return ['className', classes(value)];
      if (name === 'style') return [name, styles(value)];
      if (name.startsWith('onUpdate:')) return [\`on\${name.charAt(9).toUpperCase()}\${name.slice(10)}Change\`, value];
      if (/^on[a-z]/i.test(name)) {
        const event = name.charAt(2).toUpperCase() + name.slice(3);
        const words = event.replace(/^(Key|Mouse|Pointer|Touch|Drag|Animation|Transition|Composition|Context|Scroll|Aux)([a-z])/, (_, first: string, next: string) => first + next.toUpperCase());
        return [\`on\${words === 'Dblclick' ? 'DoubleClick' : words}\`, value];
      }
      return [names.find((n) => n.toLowerCase() === (name === 'for' ? 'htmlfor' : name)) ?? name, value];
    }),
  );
}`,
  looseEqual: `
/** Equal as form values are: lists, objects and dates by what is in them, anything else as text. */
function looseEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (a instanceof Date || b instanceof Date) return a instanceof Date && b instanceof Date && a.getTime() === b.getTime();
  if (Array.isArray(a) || Array.isArray(b)) return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((x, i) => looseEqual(x, b[i]));
  if (typeof a === 'object' && typeof b === 'object' && a && b) {
    const [x, y] = [a as Record<string, unknown>, b as Record<string, unknown>];
    return Object.keys(x).length === Object.keys(y).length && Object.keys(x).every((key) => key in y && looseEqual(x[key], y[key]));
  }
  if ((typeof a === 'object' && a) || (typeof b === 'object' && b)) return false;
  return String(a) === String(b);
}`,
  toNumber: `
/** The number a text starts with, or the text itself when it starts with none. */
function toNumber(text: any): any {
  const number = parseFloat(text);
  return Number.isNaN(number) ? text : number;
}`,
  itemsOf: `
/** What a list goes through: items, the values of an object, or the numbers from 1. */
function itemsOf(list: any): any[] {
  if (list === null || list === undefined) return [];
  if (typeof list === 'number') return Array.from({ length: list }, (_, i) => i + 1);
  return typeof list === 'string' || typeof list[Symbol.iterator] === 'function' ? Array.from(list) : Object.values(list);
}`,
  listen: `
/** A ref that listens to an event React has no prop for. */
function listen(event: string, handler: (event: any) => void, options?: AddEventListenerOptions) {
  let heard: Element | null = null;
  return (element: Element | null) => {
    heard?.removeEventListener(event, handler, options);
    heard = element;
    heard?.addEventListener(event, handler, options);
  };
}`,
  showing: `
/** A ref that gives a field its text whenever the component is drawn, and leaves it alone while someone types. */
function showing(text: unknown) {
  return (field: HTMLInputElement | HTMLTextAreaElement | null) => {
    const shown = text === null || text === undefined ? '' : String(text);
    if (field && field.value !== shown) field.value = shown;
  };
}`,
  allRefs: `
/** Several refs of one element as one. */
function allRefs(...refs: (Ref<any> | undefined)[]) {
  let undo: (() => void)[] = [];
  return (element: any) => {
    const before = undo;
    undo = [];
    before.forEach((leave) => leave());
    if (!element) return;
    undo = refs.map((ref) => {
      if (typeof ref === 'function') return ref(element) || (() => ref(null));
      if (ref) ref.current = element;
      return () => void (ref && (ref.current = null));
    });
  };
}`,
  useAfterView: `
/** Gives a function that runs code once the page shows every state set so far; its promise is that moment. */
function useAfterView() {
  const waiting = useRef<(() => void)[]>([]);
  const [, showAgain] = useState(0);
  useLayoutEffect(() => {
    waiting.current.splice(0).forEach((run) => run());
  });
  return useCallback(
    (run?: () => void) =>
      new Promise<void>((done) => {
        waiting.current.push(() => {
          run?.();
          done();
        });
        showAgain((n) => n + 1);
      }),
    [],
  );
}`,
} as const;

export type Helper = keyof typeof SOURCES;

/** What a helper needs beside it, and from React. */
const NEEDS: Partial<Record<Helper, { helpers?: Helper[]; values?: string[]; types?: string[] }>> = {
  toText: { helpers: ['inText'] },
  mergeProps: { helpers: ['classes'] },
  reactProps: { helpers: ['classes', 'styles'] },
  styles: { helpers: ['fromCss'], types: ['CSSProperties'] },
  fromCss: { types: ['CSSProperties'] },
  allRefs: { types: ['Ref'] },
  useAfterView: { values: ['useRef', 'useState', 'useLayoutEffect', 'useCallback'] },
};

export class Helpers {
  private readonly used = new Map<Helper, string>();

  constructor(private readonly names: Names) {}

  /** The helper's name in this file. */
  use(helper: Helper): string {
    const known = this.used.get(helper);
    if (known) return known;
    const name = this.names.fresh(helper);
    this.used.set(helper, name);
    NEEDS[helper]?.helpers?.forEach((h) => this.use(h));
    return name;
  }

  call(helper: Helper, ...args: t.Expression[]): t.CallExpression {
    return t.callExpression(t.identifier(this.use(helper)), args);
  }

  /** Listens to an event on the element itself. */
  listen(n: Element, e: FormEvent): void {
    const options = e.capture ? [t.objectProperty(t.identifier('capture'), t.booleanLiteral(true))] : [];
    // left out, a browser may take a wheel or touch handler for one that never holds the page
    if (e.passive || /^(wheel|touchstart|touchmove)$/.test(e.name)) options.push(t.objectProperty(t.identifier('passive'), t.booleanLiteral(e.passive)));
    this.ref(n, this.call('listen', t.stringLiteral(e.name), e.handler, ...(options.length ? [t.objectExpression(options)] : [])));
  }

  /** One more ref for an element. */
  ref(n: Element, ref: t.Expression): void {
    if (!n.ref) n.ref = ref;
    else if (t.isCallExpression(n.ref) && t.isIdentifier(n.ref.callee, { name: this.used.get('allRefs') })) n.ref.arguments.push(ref);
    else n.ref = this.call('allRefs', n.ref, ref);
  }

  /** The helpers as code of the file, with what they take from React added to its imports. */
  write(unit: FormUnit): t.Statement[] {
    const statements: t.Statement[] = [];
    for (const [helper, name] of this.used) {
      const { program } = parse(SOURCES[helper].trim(), { sourceType: 'module', plugins: ['typescript'] });
      // the names the helpers have in this file, which are other ones where the file has these already
      const renamed = new Map([[helper as string, name], ...[...this.used].map(([h, n]): [string, string] => [h, n])]);
      t.traverseFast(program, (n) => void (t.isIdentifier(n) && renamed.has(n.name) && (n.name = renamed.get(n.name)!)));
      // the parser gives a comment to the statement before it too, and it would be written twice
      for (const s of program.body) s.trailingComments = null;
      statements.push(...program.body);
      const { values = [], types = [] } = NEEDS[helper] ?? {};
      for (const [list, typeOnly] of [[values, false], [types, true]] as const) {
        for (const imported of list) if (!unit.imports.some((i) => i.from === 'react' && i.imported === imported && (typeOnly || !i.typeOnly))) unit.imports.push({ from: 'react', imported, local: imported, typeOnly });
      }
    }
    return statements;
  }
}
