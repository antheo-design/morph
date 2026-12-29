import type * as t from '@babel/types';
import { asMarkup } from '../../form/names.js';
import { freeNames } from '../../form/rename.js';
import type { FormNode, FormStep } from '../../form/types.js';
import { walkCode, walkNode } from '../../form/walk.js';
import { allOf, negated } from '../../form/conditions.js';

type Provide = Extract<FormStep, { kind: 'provide' }>;
type ComponentNode = Extract<FormNode, { kind: 'component' }>;

/**
 * `<Theme.Provider value={x}>` around everything that could ask for it is what other frameworks write as `provide(Theme, x)`
 * in the setup, so it is read as that step. Everything means every component and all markup from outside that the view shows:
 * an element that stands beside the provider cannot tell the difference, and neither can the component of a package around it. A provider that only some of them are inside of, or
 * one in a list, stays in the view as the component `Theme.Provider`.
 *
 * `holders`: names of the component whose value holds markup, so a view that names one may show a component through it.
 */
export function provided(view: FormNode, holders: ReadonlySet<string>, fromPackage: (component: string) => boolean): { view: FormNode; provides: Provide[] } {
  const provides: Provide[] = [];
  let shown = view;
  for (let found = only(shown, holders, fromPackage); found; found = only(shown, holders, fromPackage)) {
    const { node, value } = found;
    const given = allOf(found.conditions);
    provides.push({ kind: 'provide', context: node.name.slice(0, -SUFFIX.length), value, ...(given ? { given } : {}), at: node.at });
    const inside = node.slots[0]?.children ?? [];
    shown = shown === node ? (inside.length === 1 ? inside[0]! : { kind: 'group', children: inside, at: node.at }) : withChildren(shown, node, inside);
  }
  return { view: shown, provides };
}

const SUFFIX = '.Provider';

/** The value of a provider that is given nothing else. */
function valueOf(node: FormNode): t.Expression | null {
  if (node.kind !== 'component' || node.picks || !node.name.endsWith(SUFFIX)) return null;
  const [first] = node.props;
  if (node.props.length !== 1 || first?.name !== 'value' || first.value === true || node.ref || node.events.length) return null;
  return node.slots.every((s) => s.name === 'children' && s.args.length === 0) ? first.value : null;
}

/** The one thing in the view that could ask for a context, when that is a provider; what is inside it does not count here. */
function only(view: FormNode, holders: ReadonlySet<string>, fromPackage: (component: string) => boolean): { node: ComponentNode; value: t.Expression; conditions: t.Expression[] } | null {
  const providers: { node: ComponentNode; value: t.Expression; conditions: t.Expression[] }[] = [];
  let others = 0;
  const visit = (n: FormNode, conditions: t.Expression[]): void => {
    const value = valueOf(n);
    if (value && n.kind === 'component') return void providers.push({ node: n, value, conditions });
    switch (n.kind) {
      case 'component':
        // a package cannot know a context of the project; only what is written inside its component can ask for it
        if (!n.picks && fromPackage(n.name) && n.slots.every((s) => !s.args.length) && !n.props.some((p) => p.value !== true && mayDraw(p.value, holders))) {
          return n.slots.forEach((s) => s.children.forEach((c) => visit(c, conditions)));
        }
        others++;
        return;
      case 'slot':
        others++;
        return;
      case 'value':
        if (holdsMarkup(n.expr, holders)) others++;
        return;
      case 'each':
        if (n.children.some(asks)) others++;
        return;
      case 'when': {
        const passed: t.Expression[] = [];
        for (const b of n.branches) {
          const here = [...conditions, ...passed, ...(b.test ? [b.test] : [])];
          b.children.forEach((c) => visit(c, here));
          if (b.test) passed.push(negated(b.test));
        }
        return;
      }
      case 'group':
        // a provider's value may read a constant of the group, which a step cannot
        if (n.locals?.length) return void (n.children.some(asks) && others++);
        return n.children.forEach((c) => visit(c, conditions));
      case 'element':
      case 'keyed':
      case 'presence':
      case 'portal':
        n.children.forEach((c) => visit(c, conditions));
    }
  };
  /** whether anything in here could ask for a context */
  const asks = (n: FormNode): boolean => {
    let found = false;
    walkNode(n, { node: (x) => void ((x.kind === 'component' || x.kind === 'slot' || (x.kind === 'value' && holdsMarkup(x.expr, holders))) && (found = true)) });
    return found;
  };
  visit(view, []);
  return providers.length === 1 && others === 0 ? providers[0]! : null;
}

/** Whether a value has markup in it, or names a component that whoever gets it can draw. */
const mayDraw = (expr: t.Expression, holders: ReadonlySet<string>): boolean => holdsMarkup(expr, holders) || [...freeNames(expr)].some((n) => /^[A-Z]/.test(n));

function holdsMarkup(expr: t.Expression, holders: ReadonlySet<string>): boolean {
  let found = [...freeNames(expr)].some((n) => holders.has(n));
  walkCode(expr, { enter: (n) => void (asMarkup(n) && (found = true)) });
  return found;
}

/** The view with one node of it replaced by the nodes that were inside it. */
function withChildren<N extends FormNode>(view: N, gone: FormNode, inside: FormNode[]): N {
  const list = (nodes: FormNode[]): FormNode[] => nodes.flatMap((n) => (n === gone ? inside : [withChildren(n, gone, inside)]));
  if (view.kind === 'when') return { ...view, branches: view.branches.map((b) => ({ ...b, children: list(b.children) })) };
  if (view.kind === 'component') return { ...view, slots: view.slots.map((s) => ({ ...s, children: list(s.children) })) };
  return 'children' in view ? { ...view, children: list(view.children) } : view;
}
