import * as t from '@babel/types';
import type { FormStep } from '../form/types.js';
import { bare, codeOf, eachViewCode, isUse, walk } from './forms.js';
import type { Owner } from './project.js';
import { rewritten } from './rewrite.js';
import { shapeOf } from './shape.js';

/**
 * React code keeps the newest value of something in a ref, for functions that outlive the render they were made in:
 *
 *     const latest = useRef(onChange);
 *     latest.current = onChange;                          // on every render
 *     const change = useCallback((v) => latest.current?.(v), []);
 *
 * The other frameworks have no need for it: their functions read the prop itself. So that the two can meet, `latest.current`
 * is written here as `$newest(onChange)`: what the last render was given. It is not the plain name, which is the value of the
 * render the function is from, and it does not follow a write of the same turn, since React has not rendered yet.
 *
 * It is only done where nothing else can be in the ref: it is written in one place, on the way through every render, with
 * what it started with, and it is read only by code that runs after a render.
 */
export const NEWEST = '$newest';

/** The value of a `$newest(x)`, or null when the node is anything else. */
export function asNewest(node: t.Node): t.Expression | null {
  if (!t.isCallExpression(node) || !t.isIdentifier(node.callee, { name: NEWEST })) return null;
  return node.arguments[0] as t.Expression;
}

type Box = Extract<FormStep, { kind: 'box' }>;

export function withNewestRefs(react: Owner, output: Owner): Owner {
  const kept = react.steps.filter((s): s is Box => s.kind === 'box' && !output.steps.some((o) => 'name' in o && o.name === s.name));
  return kept.reduce((of, box) => follow(of, box) ?? of, react);
}

function follow(of: Owner, box: Box): Owner | null {
  const write = writeOf(of, box);
  if (!write || !box.init || !readsLater(of, box.name, write)) return null;
  const { right } = write.expression;
  if (shapeOf(box.init, (n) => n) !== shapeOf(right, (n) => n)) return null;
  const steps = of.steps.flatMap((s): FormStep[] => {
    if (s === box) return [];
    if (!isEveryRender(s) || !s.body.body.includes(write)) return [s];
    const rest = s.body.body.filter((x) => x !== write);
    return rest.length ? [{ ...s, body: { ...s.body, body: rest } }] : [];
  });
  const names = new Map(of.names);
  names.delete(box.name);
  return rewritten({ ...of, names, steps }, (n) => (isHeld(n, box.name) ? { ...t.callExpression(t.identifier(NEWEST), [t.cloneNode(right)]), loc: n.loc } : null));
}

const isHeld = (n: t.Node, name: string): n is t.MemberExpression => t.isMemberExpression(n) && !n.computed && t.isIdentifier(n.property, { name: 'current' }) && t.isIdentifier(n.object, { name });

/** Code of the component's own body, which React runs with every render. */
const isEveryRender = (s: FormStep): s is Extract<FormStep, { kind: 'effect' }> => s.kind === 'effect' && s.when === 'render' && s.deps === 'every' && !s.given;

type Write = t.ExpressionStatement & { expression: t.AssignmentExpression };

/** The statement that puts the value of each render in the ref, when it is a statement of the component itself and gives a plain name. */
function writeOf(of: Owner, { name }: Box): Write | null {
  for (const s of of.steps) {
    if (!isEveryRender(s)) continue;
    // whatever may end the code before it, or skip it, makes it no write of every render
    if (!s.body.body.every((x) => t.isExpressionStatement(x) || t.isVariableDeclaration(x))) continue;
    const found = s.body.body.find((x): x is Write => t.isExpressionStatement(x) && t.isAssignmentExpression(x.expression, { operator: '=' }) && isHeld(x.expression.left, name));
    if (found) return t.isIdentifier(bare(found.expression.right)) ? found : null;
  }
  return null;
}

/** Whether every other use of the ref reads what it holds, in code that runs once the render is done. */
function readsLater(of: Owner, name: string, write: Write): boolean {
  let fine = true;
  const look = (code: t.Node, isLater: boolean): void =>
    walk(code, (n, parent) => {
      if (n === write) return false;
      if (t.isFunction(n) && !isLater) {
        // a function made while rendering may also be called there
        look(n, true);
        return false;
      }
      if (t.isIdentifier(n, { name }) && isUse(n, parent)) fine &&= isLater && !!parent && isHeld(parent, name);
      // something is stored in what the ref holds
      const target = t.isAssignmentExpression(n) ? n.left : t.isUpdateExpression(n) || t.isUnaryExpression(n, { operator: 'delete' }) ? n.argument : null;
      if (target) walk(target, (x) => void (isHeld(x, name) && (fine = false)));
      return fine;
    });
  const renders = calledWhileRendering(of);
  for (const s of of.steps) for (const code of codeOf(s)) look(code, (s.kind === 'effect' && s.when !== 'render') || (s.kind === 'function' && !renders.has(s.name)));
  if ('view' in of) eachViewCode([of.view], (code, use) => look(code, use.kind === 'event'));
  if ('returns' in of && of.returns) look(of.returns, false);
  return fine;
}

/** The functions of a component that its rendering calls, by themselves or through one another. */
function calledWhileRendering(of: Owner): Set<string> {
  const out = new Set<string>();
  const functions = new Map(of.steps.flatMap((s) => (s.kind === 'function' ? [[s.name, s.node] as const] : [])));
  const look = (code: t.Node, whole = false): void =>
    walk(code, (n) => {
      if (t.isFunction(n) && !whole) return false;
      const callee = t.isCallExpression(n) || t.isOptionalCallExpression(n) ? bare(n.callee) : null;
      if (!t.isIdentifier(callee) || !functions.has(callee.name) || out.has(callee.name)) return true;
      out.add(callee.name);
      look(functions.get(callee.name)!, true);
      return true;
    });
  for (const s of of.steps) if (s.kind === 'effect' ? s.when === 'render' : s.kind !== 'function') codeOf(s).forEach((c) => look(c));
  if ('view' in of) eachViewCode([of.view], (code, use) => use.kind !== 'event' && look(code));
  if ('returns' in of && of.returns) look(of.returns);
  return out;
}
