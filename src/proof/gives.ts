import * as t from '@babel/types';
import { bare, childrenOf, isWriteCall } from './forms.js';
import { CALLBACK_METHODS, CHANGING_METHODS } from './standard.js';
import { isFresh } from './value.js';

/** The names a piece of code declares for itself, from the inside out. */
interface Own {
  names: ReadonlySet<string>;
  /** of those, the ones that always hold a list or object made right there, which nobody else can see changing */
  made: ReadonlySet<string>;
  around: Own | null;
}

const NONE: ReadonlySet<string> = new Set();
/** The place that declares a name, among the code's own. */
const owner = (own: Own | null, name: string): Own | null => (!own || own.names.has(name) ? own : owner(own.around, name));
const mayStore = (own: Own | null, target: t.Node): boolean => targets(target).every(({ name, whole }) => (whole ? owner(own, name) !== null : !!owner(own, name)?.made.has(name)));

/**
 * Whether code that runs while a component renders does nothing but give its value. Calls count as giving one, since
 * rendering is pure by React's own rule. What does not: storing something, and changing a list or object in place that
 * the code did not make itself, also in a function a list method calls at once. A function that is only a value (a
 * handler inside an object) is not run, so what it does is no matter here.
 */
export const onlyGives = (node: t.Node): boolean => gives(node, null);

function gives(node: t.Node, own: Own | null): boolean {
  if (t.isFunction(node)) return true;
  if (t.isAwaitExpression(node) || t.isYieldExpression(node) || isWriteCall(node)) return false;
  if (t.isAssignmentExpression(node)) return mayStore(own, node.left) && gives(node.right, own);
  if (t.isUpdateExpression(node) || t.isUnaryExpression(node, { operator: 'delete' })) return mayStore(own, node.argument);
  if (t.isCallExpression(node) || t.isOptionalCallExpression(node)) return callGives(node, own);
  return within(node, own);
}

function within(node: t.Node, own: Own | null): boolean {
  const declared = declaredBy(node);
  const inner = declared ? { ...declared, around: own } : own;
  return childrenOf(node).every((c) => gives(c, inner));
}

function callGives(node: t.CallExpression | t.OptionalCallExpression, own: Own | null): boolean {
  const callee = bare(node.callee);
  /** `total`: the parameter that holds a list or object made for this call */
  const run = (fn: t.Node, total: string | null): boolean => {
    const f = bare(fn);
    if (!t.isFunction(f)) return gives(f, own);
    const names = new Set(f.params.flatMap((p) => Object.keys(t.getBindingIdentifiers(p))));
    return !f.async && !f.generator && gives(f.body, { names, made: total ? new Set([total]) : NONE, around: own }) && f.params.every((p) => within(p, own));
  };
  // `(() => { … })()`
  if (t.isFunction(callee)) return run(callee, null) && node.arguments.every((a) => gives(a, own));
  if (!(t.isMemberExpression(callee) || t.isOptionalMemberExpression(callee)) || callee.computed || !t.isIdentifier(callee.property)) return childrenOf(node).every((c) => gives(c, own));
  const { name } = callee.property;
  const { object } = callee;
  if (CHANGING_METHODS.has(name) && !isFresh(bare(object)) && !targets(object).every(({ name: n }) => owner(own, n)?.made.has(n))) return false;
  if (!gives(object, own)) return false;
  const [first, second] = node.arguments;
  // the first parameter of `reduce` is what it starts with, or what the round before gave
  const total = first && t.isFunction(bare(first)) ? (bare(first) as t.Function).params[0] : undefined;
  const made = /^reduce/.test(name) && t.isIdentifier(total) && second && isFresh(bare(second)) ? total.name : null;
  const now = CALLBACK_METHODS.has(name) || (name === 'from' && t.isIdentifier(object, { name: 'Array' }));
  return node.arguments.every((a) => (now ? run(a, made) : gives(a, own)));
}

/** A variable that is written, or written into; a target that starts anywhere else has a name nothing can have. */
interface Target {
  name: string;
  /** the variable itself, not a member of what it holds */
  whole: boolean;
}

function targets(node: t.Node): Target[] {
  const at = bare(node);
  if (t.isMemberExpression(at) || t.isOptionalMemberExpression(at)) return targets(at.object).map((x) => ({ ...x, whole: false }));
  if (t.isIdentifier(at)) return [{ name: at.name, whole: true }];
  if (t.isObjectPattern(at)) return at.properties.flatMap((p) => targets(t.isRestElement(p) ? p.argument : p.value));
  if (t.isArrayPattern(at)) return at.elements.flatMap((e) => (e ? targets(e) : []));
  if (t.isAssignmentPattern(at)) return targets(at.left);
  if (t.isRestElement(at)) return targets(at.argument);
  return [{ name: '(something else)', whole: false }];
}

/** The names a block or loop declares for what is inside it. */
function declaredBy(node: t.Node): Pick<Own, 'names' | 'made'> | null {
  const statements: readonly (t.Node | null | undefined)[] = t.isBlockStatement(node) ? node.body : t.isForStatement(node) ? [node.init] : t.isForOfStatement(node) || t.isForInStatement(node) ? [node.left] : [];
  const names = new Set<string>();
  const made = new Set<string>();
  for (const s of statements) {
    if (!t.isVariableDeclaration(s)) continue;
    for (const d of s.declarations) {
      for (const n of Object.keys(t.getBindingIdentifiers(d.id))) names.add(n);
      if (s.kind === 'const' && t.isIdentifier(d.id) && d.init && isFresh(bare(d.init))) made.add(d.id.name);
    }
  }
  return names.size ? { names, made } : null;
}
