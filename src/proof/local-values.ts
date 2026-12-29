import * as t from '@babel/types';
import { bare, codeOf, eachViewCode, isUse, isWriteCall, walk } from './forms.js';
import type { Scope } from './scope.js';

/**
 * What names hold, coarsely: every value a name is ever given, wherever that happens. It goes by name only, so two
 * locals with one name count as one. That can only add to what a name may hold, and all that asks here (reach.ts) must
 * never miss a function that gets out.
 */
export type Values = ReadonlyMap<string, readonly t.Node[]>;

class Gathered {
  readonly values = new Map<string, t.Node[]>();

  put(name: string, value: t.Node): void {
    const mine = this.values.get(name) ?? [];
    if (!mine.includes(value)) this.values.set(name, [...mine, value]);
  }
  pattern(names: t.Node, value: t.Node): void {
    for (const n of Object.keys(t.getBindingIdentifiers(names, false, true))) this.put(n, value);
  }
}

/** The object a member expression starts from. */
export function rootOf(node: t.Node): t.Node {
  let at = bare(node);
  while (t.isMemberExpression(at) || t.isOptionalMemberExpression(at)) at = bare(at.object);
  return at;
}

/** What the locals of some code hold. `itself`: without what is put into a member of it. */
export function localValues(root: t.Node, itself = false): Values {
  const out = new Gathered();
  walk(root, (n) => {
    // what is taken out of an object may have been put into it, so it is not told what it is (the pattern is no value of anything)
    if (t.isVariableDeclarator(n) && n.init) out.pattern(n.id, itself && !t.isIdentifier(n.id) ? n.id : n.init);
    else if (t.isFunctionDeclaration(n) && n.id) out.put(n.id.name, n);
    else if (t.isForOfStatement(n) && t.isVariableDeclaration(n.left)) for (const d of n.left.declarations) out.pattern(d.id, n.right);
    else if (t.isAssignmentExpression(n)) {
      const start = rootOf(n.left);
      if (!t.isIdentifier(start)) out.pattern(n.left, n.right);
      else if (!itself || start === bare(n.left)) out.put(start.name, n.right);
    } else if (t.isCallExpression(n) || t.isOptionalCallExpression(n)) {
      // `list.forEach((x) => …)`: what a function is called with comes from what surrounds it
      const callee = bare(n.callee);
      const from = [...(t.isMemberExpression(callee) || t.isOptionalMemberExpression(callee) ? [callee.object] : []), ...n.arguments.filter((a) => !t.isFunction(bare(a)))];
      for (const f of [callee, ...n.arguments.map((a) => bare(a))]) if (t.isFunction(f)) for (const p of f.params) for (const v of from) out.pattern(p, v);
    }
  });
  return out.values;
}

const known = new WeakMap<Scope, Values>();

/** What the state and refs of a component hold, and the names its view gives to rows and to what it works out for them. */
export function heldBy(scope: Scope): Values {
  const before = known.get(scope);
  if (before) return before;
  const out = new Gathered();
  const code = (root: t.Node): void =>
    walk(root, (n) => {
      const cell = isWriteCall(n) ? n.arguments[0] : null;
      if (t.isIdentifier(cell)) for (const v of (n as t.CallExpression).arguments.slice(1)) out.put(cell.name, v);
      if (!t.isAssignmentExpression(n)) return;
      const start = rootOf(n.left);
      const { kind } = t.isIdentifier(start) ? scope.lookup(start.name) : { kind: null };
      if (t.isIdentifier(start) && (kind === 'box' || kind === 'element')) out.put(start.name, n.right);
    });
  for (const s of scope.steps) {
    if ((s.kind === 'cell' || s.kind === 'box' || s.kind === 'reducer') && s.init) out.put(s.name, s.init);
    codeOf(s).forEach(code);
  }
  if ('view' in scope.of) {
    eachViewCode([scope.of.view], (c, { kind, node }) => {
      code(c);
      if (kind === 'list' && node.kind === 'each' && node.item) out.pattern(node.item, c);
      if (kind === 'local' && 'locals' in node) for (const d of node.locals?.flatMap((l) => l.declarations) ?? []) if (d.init) out.pattern(d.id, d.init);
    });
  }
  known.set(scope, out.values);
  return out.values;
}

/** A piece of code together with everything the names in it may hold, and what those name in turn. */
export function withValues(code: t.Node, ...all: Values[]): t.Node[] {
  const out = [code];
  // `out` grows while it is gone through
  for (const node of out) {
    walk(node, (n, parent) => {
      if (t.isIdentifier(n) && isUse(n, parent)) for (const v of all.flatMap((values) => values.get(n.name) ?? [])) if (!out.includes(v)) out.push(v);
    });
  }
  return out;
}
