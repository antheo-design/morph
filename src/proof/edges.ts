import * as t from '@babel/types';
import type { FormAttr, FormNode } from '../form/types.js';
import type { Bench } from './bench.js';
import type { ElementItem } from './element.js';
import { codeOf, eachViewCode, walk } from './forms.js';
import type { Item } from './items.js';
import type { Kit } from './kit.js';
import type { Scope } from './scope.js';
import type { Term } from './term.js';

/**
 * A converted file is laid out in lines, and a line that ends beside a text can leave a space at its edge:
 *
 *     <p>{{ n }} selected
 *     </p>
 *
 * Where a text begins or ends a block, CSS takes such a space away when it lays the text out (CSS Text 3, 4.1.2), so nobody
 * sees it, copies it or hears it. In a line it does show, as the gap before the next word, and so it does where
 * `white-space` keeps it. Those stay a difference.
 */
export const BLOCKS: ReadonlySet<string> = new Set('address article aside blockquote button caption dd details div dl dt fieldset figcaption figure footer form h1 h2 h3 h4 h5 h6 header legend li main nav ol p section summary td th ul'.split(' '));
/** the spaces CSS folds; a no-break space is not one of them */
const START = /^[ \t\n\r\f]+/;
const END = /[ \t\n\r\f]+$/;

/** The parts of a block without the space at the edges that only one of the two has. */
export function withoutEdgeSpace(b: Bench, x: ElementItem, y: ElementItem, as: readonly Item[], bs: readonly Item[]): [Item[], Item[]] {
  const lists: [Item[], Item[]] = [[...as], [...bs]];
  for (const [at, space] of [['first', START], ['last', END]] as const) {
    const ends = lists.map((list) => (at === 'first' ? list[0] : list.at(-1)));
    const [p, q] = ends.map((i) => (i?.kind === 'text' ? spaceOf(i.text, at, space) : ''));
    if (p === q) continue;
    if (![x, y].every(isBlock) || [x, y].some(({ where }) => looksAtSpace(where.scope))) continue;
    b.kit.by('space-at-the-edge-of-a-block');
    b.sheet.outside.add(`No style sheet and nothing around the component lays \`<${x.node.tag}>\` out in a line or keeps the spaces of its text, and nobody reads that text out of the page's nodes: a block drops the space at its edges.`);
    lists.forEach((list, i) => {
      const n = at === 'first' ? 0 : list.length - 1;
      const item = ends[i];
      if (item?.kind === 'text') list.splice(n, 1, { ...item, text: without(b.kit, item.text, at, space) });
    });
  }
  return [b.items.joined(lists[0]), b.items.joined(lists[1])];
}

/** The constant part a text begins or ends with. */
function edgeOf(text: Term, at: 'first' | 'last'): Term {
  return text.t === 'glue' ? (at === 'first' ? text.parts[0]! : text.parts.at(-1)!) : text;
}

function spaceOf(text: Term, at: 'first' | 'last', space: RegExp): string {
  const edge = edgeOf(text, at);
  return edge.t === 'const' && typeof edge.value === 'string' ? (space.exec(edge.value)?.[0] ?? '') : '';
}

function without(kit: Kit, text: Term, at: 'first' | 'last', space: RegExp): Term {
  const cut = (x: Term): Term => (x.t === 'const' && typeof x.value === 'string' ? kit.const(x.value.replace(space, '')) : x);
  if (text.t !== 'glue') return cut(text);
  const n = at === 'first' ? 0 : text.parts.length - 1;
  return kit.glue(text.parts.map((p, i) => (i === n ? cut(p) : p)));
}

/** Whether an element is a block by its tag, and no class or style of its own says otherwise. */
function isBlock({ node, where }: ElementItem): boolean {
  if (!BLOCKS.has(node.tag) || node.attrs.some((a) => a.name === 'contenteditable')) return false;
  const says = (name: string, what: RegExp): boolean => node.attrs.some((a) => a.name === name && textsIn(a, where.scope).some((s) => what.test(s)));
  return !says('class', /(^|[\s:])(inline|contents)(?=\s|$)/) && !says('style', /\bdisplay\b/);
}

/** Every text in the value of an attribute, also in the constants of the file it takes them from. */
function textsIn({ value }: FormAttr, scope: Scope): string[] {
  if (value === true) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  const look = (code: t.Node): void =>
    walk(code, (n) => {
      out.push(...wordsOf(n));
      if (!t.isIdentifier(n) || seen.has(n.name)) return;
      seen.add(n.name);
      const named = scope.lookup(n.name);
      if (named.kind === 'module' && named.node) look(named.node);
      const step = scope.steps.find((s) => s.kind === 'derived' && s.name === n.name);
      if (step?.kind === 'derived') look(step.value);
    });
  look(value);
  return out;
}

function wordsOf(n: t.Node): string[] {
  if (t.isStringLiteral(n)) return [n.value];
  if (t.isTemplateElement(n)) return [n.value.cooked ?? n.value.raw];
  return t.isIdentifier(n) ? [n.name] : [];
}

const known = new WeakMap<Scope, boolean>();

/** The nodes that stand directly in another. */
export const inside = (n: FormNode): FormNode[] => ('children' in n ? n.children : n.kind === 'when' ? n.branches.flatMap((b) => b.children) : n.kind === 'component' ? n.slots.flatMap((s) => s.children) : n.kind === 'slot' ? n.fallback : []);
const holdsPre = (n: FormNode): boolean => (n.kind === 'element' && n.tag === 'pre') || inside(n).some(holdsPre);

/** Whether a file keeps the spaces of some text (which the elements inside take over), or reads text out of the page. */
function looksAtSpace(scope: Scope): boolean {
  const before = known.get(scope);
  if (before !== undefined) return before;
  const { unit } = scope.file;
  let found = unit.styles.some((s) => /white-space|text-wrap/.test(s.css)) || unit.components.some((c) => holdsPre(c.view));
  const look = (code: t.Node): void => walk(code, (n) => void (found ||= wordsOf(n).some((s) => /(^|[\s:])whitespace-(pre|break-spaces)|^(whiteSpace|white-space|whiteSpaceCollapse|textContent|innerText|outerText|innerHTML|outerHTML|nodeValue|createTreeWalker)$/.test(s))));
  unit.module.forEach(look);
  for (const of of [...unit.components, ...unit.hooks]) of.steps.flatMap(codeOf).forEach(look);
  for (const c of unit.components) eachViewCode([c.view], look);
  known.set(scope, found);
  return found;
}
