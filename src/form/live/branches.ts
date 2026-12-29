import * as t from '@babel/types';
import { MARKUP } from '../names.js';
import type { FormNode } from '../types.js';

type When = Extract<FormNode, { kind: 'when' }>;
type Branch = Pick<When['branches'][number], 'children'>;

/**
 * Vue and Svelte build a branch of a condition anew whenever it comes; what one branch shows is never handed on to
 * another. React compares what stands in the same place, and keeps an element or component that is of the same kind,
 * with its state, the focus and what was typed into it. Where two branches have such a pair, each of the two gets a key
 * of its own, which is how React is told that they are not the same. Branches of other kinds are left as they are.
 *
 * `key`: a new key each time, that nothing beside these branches uses. `keepsOwn`: a node whose own key decides, in the
 * framework as in React.
 */
export function anew<B extends Branch>(branches: B[], key: () => string, keepsOwn: (n: FormNode) => boolean = () => false): B[] {
  const met = new Set<FormNode>();
  branches.forEach((a, i) => {
    for (const b of branches.slice(i + 1)) {
      a.children.forEach((n, at) => {
        const other = b.children[at];
        if (!other || !meets(n, other) || (keepsOwn(n) && keepsOwn(other))) return;
        met.add(n).add(other);
      });
    }
  });
  if (!met.size) return branches;
  return branches.map((b) => ({ ...b, children: b.children.map((n): FormNode => (met.has(n) ? { kind: 'keyed', key: t.stringLiteral(key()), children: [n], at: n.at } : n)) }));
}

/** What a node is to React where it stands: the kinds of things one of which it shows. `anything`: that cannot be told here. */
type Kinds = Set<string> | 'anything';

/** Whether React could take the one for the other. */
function meets(a: FormNode, b: FormNode): boolean {
  if (a.kind === 'keyed' && b.kind === 'keyed' && isText(a.key) && isText(b.key) && a.key.value !== b.key.value) return false;
  const [x, y] = [kindsOf(a), kindsOf(b)];
  if (x === 'anything') return y === 'anything' || y.size > 0;
  return y === 'anything' ? x.size > 0 : [...x].some((k) => y.has(k));
}

const isText = (key: t.Expression): key is t.StringLiteral | t.NumericLiteral => t.isStringLiteral(key) || t.isNumericLiteral(key);

function kindsOf(n: FormNode): Kinds {
  switch (n.kind) {
    case 'element':
      return new Set([`${n.motion ? 'motion.' : ''}${n.tag}`]);
    case 'component':
      return n.picks ? 'anything' : new Set([`component ${n.name}`]);
    // a text has nothing to keep
    case 'text':
    case 'html':
      return new Set();
    case 'value':
      return holdsMarkup(n.expr) ? 'anything' : new Set();
    case 'slot':
      return 'anything';
    case 'when':
      return together(n.branches.map((b) => several(b.children)));
    case 'group':
      return several(n.children);
    // the key is compared before the kind is, and a row has its key or its place for one
    case 'keyed':
      return within('keyed', several(n.children));
    case 'each':
      return within('row', several(n.children));
    case 'portal':
      return within('portal', several(n.children));
    case 'presence':
      return new Set(['presence']);
  }
}

/** Several nodes in one place are a fragment, and React also looks at the first of them where one node stood. */
function several(nodes: readonly FormNode[]): Kinds {
  const [first] = nodes;
  if (!first) return new Set();
  return nodes.length === 1 ? kindsOf(first) : together([new Set(['fragment']), kindsOf(first)]);
}

function within(what: string, inner: Kinds): Kinds {
  return inner === 'anything' ? inner : new Set([...inner].map((k) => `${what} ${k}`));
}

function together(all: Kinds[]): Kinds {
  return all.includes('anything') ? 'anything' : new Set(all.flatMap((k) => [...k]));
}

function holdsMarkup(expr: t.Expression): boolean {
  let found = false;
  t.traverseFast(expr, (n) => void (t.isIdentifier(n, { name: MARKUP }) && (found = true)));
  return found;
}
