import * as t from '@babel/types';
import { asWrite } from '../../../form/names.js';
import { writesTo } from '../../../form/rename.js';
import { inScope, unwrap } from '../../../form/scope.js';
import type { FormComponent, FormHook, FormSource } from '../../../form/types.js';
import { walkCode, walkComponent, walkHook, type CodeVisitor } from '../../../form/walk.js';
import { isPure } from './pure.js';

/**
 * Small things a reader leaves that nobody would write: a second name for a value that keeps its first (`const now = count`),
 * and calls joined by commas where statements can stand.
 */
export function tidy(of: FormComponent | FormHook, source: FormSource): void {
  /** functions whose answer nobody asks for: Vue's emit gives none back, and the DOM asks for none */
  const heard = new Set<t.Node>();
  walk(of, {
    node(n) {
      if (n.kind === 'element' || (n.kind === 'component' && source !== 'svelte')) n.events.forEach((e) => heard.add(e.handler));
    },
  });
  walk(of, {
    enter(n) {
      if (!t.isArrowFunctionExpression(n) || !t.isSequenceExpression(n.body)) return;
      const all = n.body.expressions;
      const last = all.at(-1)!;
      const before = all.slice(0, -1).map((e) => t.expressionStatement(e));
      if (heard.has(n) || asWrite(last)) n.body = t.blockStatement([...before, ...(isPure(last, () => false) ? [] : [t.expressionStatement(last)])]);
      else n.body = t.blockStatement([...before, t.returnStatement(last)]);
    },
  });
}

/** In React a name is one value for as long as its code runs, so another name for it says nothing. */
export function oneName(of: FormComponent | FormHook): void {
  walk(of, {
    leave(n) {
      if (t.isBlockStatement(n)) inline(n, of);
    },
  });
}

function inline(block: t.BlockStatement, of: FormComponent | FormHook): void {
  for (const s of [...block.body]) {
    if (!t.isVariableDeclaration(s, { kind: 'const' }) || s.declarations.length !== 1) continue;
    const [d] = s.declarations;
    if (!d?.init || s.leadingComments) continue;
    const pairs = aliases(d.id, d.init);
    if (!pairs?.every(([, value]) => isFixed(value, block, of))) continue;
    // where the value's name means something else further in, the second name is needed
    const at = block.body.indexOf(s);
    const rest = t.blockStatement(block.body.slice(at + 1));
    if (pairs.some(([name, value]) => writesTo(rest, name) || (t.isIdentifier(value) && hiddenWhere(rest, name, value.name)))) continue;
    walkCode(rest, {
      name(n, place) {
        const pair = pairs.find(([name]) => name === n.name);
        if (!pair || place.role !== 'read' || inScope(place.scope, n.name)) return;
        if (t.isObjectProperty(place.parent)) place.parent.shorthand = false;
        place.replace(t.identifier((pair[1] as t.Identifier).name));
      },
    });
    block.body = [...block.body.slice(0, at), ...rest.body];
  }
}

/** `now = count`, `[a, b] = [x, y]`: each new name with what it stands for. */
function aliases(target: t.Node, value: t.Expression): [string, t.Expression][] | null {
  const v = unwrap(value);
  if (t.isIdentifier(target) && !target.typeAnnotation) return t.isIdentifier(v) ? [[target.name, v]] : null;
  if (!t.isArrayPattern(target) || target.typeAnnotation || !t.isArrayExpression(v) || target.elements.length > v.elements.length) return null;
  const pairs = target.elements.map((e, i) => (e === null ? [] : t.isExpression(v.elements[i]) ? aliases(e, v.elements[i]) : null));
  return pairs.every((p) => p !== null) ? pairs.flat() : null;
}

/** A name of the component is one value for one render; a local is one when it is a `const` of this block. */
function isFixed(value: t.Expression, block: t.BlockStatement, of: FormComponent | FormHook): boolean {
  if (!t.isIdentifier(value)) return false;
  const kind = of.names.get(value.name);
  if (kind) return true;
  return block.body.some((s) => t.isVariableDeclaration(s, { kind: 'const' }) && s.declarations.some((d) => t.isIdentifier(d.id, { name: value.name })));
}

function hiddenWhere(code: t.Node, name: string, value: string): boolean {
  let hidden = false;
  walkCode(code, { name: (n, place) => void (n.name === name && !inScope(place.scope, name) && inScope(place.scope, value) && (hidden = true)) });
  return hidden;
}

function walk(of: FormComponent | FormHook, v: CodeVisitor): void {
  if ('view' in of) walkComponent(of, v);
  else walkHook(of, v);
}
