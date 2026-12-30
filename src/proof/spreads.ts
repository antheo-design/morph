import * as t from '@babel/types';
import type { Bench } from './bench.js';
import { type Kit, Undecided } from './kit.js';
import { quote } from './say.js';
import type { Scope } from './scope.js';
import type { Term } from './term.js';

/** Attributes that are written the same way, and mean the same, in every framework. `aria-` and `data-` ones are too. */
const ALIKE = new Set('id title role lang alt src href name type placeholder rel target className'.split(' '));

/** Names React does something of its own with; anywhere else they are attributes nobody asked for, or nothing. */
export const ONLY_REACT = new Set('children key ref dangerouslySetInnerHTML defaultValue defaultChecked suppressHydrationWarning suppressContentEditableWarning'.split(' '));

/** What a component takes under another name in another framework, or in another way. */
const OF_COMPONENTS = new Set([...ONLY_REACT, 'className', 'class', 'style']);

/** Handlers Vue would hang on another event than React: `onChange` of a field is React's own, and focus bubbles there. */
const OF_REACT = /^on(Change|Focus|Blur|DoubleClick|MouseEnter|MouseLeave|PointerEnter|PointerLeave|Select|BeforeInput)(Capture)?$/;

/**
 * An object spread on an element gives it attributes and handlers under the names in it, and a name does not mean the
 * same everywhere: `style={{ width: 3 }}` is three pixels in React only, `onChange` of a field is another event in Vue,
 * and `children` is content in React and an attribute elsewhere. So the same object is only the same for the page when
 *
 * - its names are known and mean the same (a literal),
 * - it is the rest of the component's own props: every parent writes those the way its framework does,
 * - or a library gave it, which gives each framework what it needs.
 *
 * The last two are taken on trust, and the report says so. Anything else is left open.
 */
export function spreadMeansTheSame(b: Bench, value: Term, scope: Scope, on: string, isComponent = false): void {
  const unlike = (x: Term, why: string): never => {
    throw new Undecided(`${quote(x)} is spread on ${on}, and ${why}`);
  };
  const look = (x: Term): void => {
    if (x.t === 'const') return;
    if (x.t === 'choice') {
      if (x.yes !== x.test) look(x.yes);
      if (x.no !== x.test) look(x.no);
      return;
    }
    if (x.t === 'record') {
      for (const e of x.entries) {
        if (!e.key) look(e.value);
        else if (e.key.t !== 'const') unlike(x, `nothing shows what the name ${quote(e.key)} in it is`);
        else {
          const name = String(e.key.value);
          const handler = /^on[A-Z]/.test(name) && !OF_REACT.test(name) && b.link.b.scope.file.unit.source === 'vue';
          const alike = isComponent ? !/^on[A-Z]/.test(name) && !OF_COMPONENTS.has(name) : ALIKE.has(name);
          if (!handler && !alike && !/^(aria|data)-/.test(name)) unlike(x, `\`${name}\` in it does not mean the same in every framework`);
        }
      }
      return;
    }
    const from = origin(x);
    if (from?.role === 'rest') b.sheet.outside.add(`What a parent gives beyond the props ${quote(scopeName(scope))} names is put on ${on} as each framework does it, and every parent writes it in that framework's way.`);
    else if (from?.role === 'import' || (from?.role === 'hook' && ofLibrary(b, from.name, scope))) b.sheet.outside.add(`${quote(x)}, which a library gives, does the same for ${on} in each framework.`);
    else unlike(x, 'nothing shows which names it holds: a style, a handler or content in it would not mean the same in every framework');
  };
  look(value);
}

const scopeName = (scope: Scope): Term | string => scope.of.name;

/** Whether nothing shows what is in an object: another component hands it over (a slot's own values), and no parent of this one does. */
export function isUnseen(kit: Kit, value: Term): boolean {
  const from = origin(value);
  return !!from && kit.handedOver.has(from);
}

/** What a value was taken from: `a` for `a.b.c` and for `a.make()`. */
function origin(x: Term): (Term & { t: 'sym' }) | null {
  for (let from = x; ; ) {
    if (from.t === 'sym') return from;
    if (from.t === 'get') from = from.object;
    else if (from.t === 'call') from = from.self ?? from.fn;
    else return null;
  }
}

/** Whether a name comes from a hook no file here declares. */
function ofLibrary(b: Bench, name: string, scope: Scope): boolean {
  const step = scope.steps.find((s) => s.kind === 'hook' && s.names.some((n) => scope.common(n) === name));
  return step?.kind === 'hook' && t.isIdentifier(step.call.callee) && b.project.hookCalled(step.call.callee.name, scope.file).hook === null;
}
