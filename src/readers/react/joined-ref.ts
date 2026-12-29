import { parse } from '@babel/parser';
import * as t from '@babel/types';
import { sameCode } from '../../form/same.js';
import { unwrap } from '../../form/scope.js';
import { walkCode } from '../../form/walk.js';
import type { AnyFunction, Reading } from './reading.js';

/**
 * A component that needs the element a parent's ref reaches has to give it to both, and React has no word for that. Every
 * code base writes it out as a function:
 *
 *   ref={(node) => { inner.current = node; if (typeof ref === 'function') ref(node); else if (ref) ref.current = node; }}
 *
 * What it means is `ref={inner}`, with the parent reaching the element of `inner`, and that is how it is read. Only a
 * function that does exactly this counts. One that also measures the element, say, stays the code it is.
 *
 * Gives the component's own ref, or the parent's when the function hands on that alone. Null when nothing here does this.
 */
export function joinedRef(fn: AnyFunction, parent: string, r: Reading): string | null {
  const found = refFunctions(fn);
  const owns = found.map((f) => ownOf(f.fn, parent, r));
  const [own] = owns;
  if (!own || owns.some((o) => o !== own)) return null;
  // whatever else reads the parent's ref needs it as it is
  const inside = found.reduce((n, f) => n + reads(f.whole, parent), 0);
  if (reads(fn.body, parent) !== inside) return null;
  for (const f of found) {
    r.file.account.leftOut(f.whole);
    f.replace(own);
  }
  return own;
}

interface RefFunction {
  fn: AnyFunction;
  /** everything that goes when the function does: its declaration too, when it has one */
  whole: t.Node;
  replace(ref: string): void;
}

/** The functions given to an element as its `ref`: written there, or a constant of the component read nowhere else. */
function refFunctions(component: AnyFunction): RefFunction[] {
  const out: RefFunction[] = [];
  const { body } = component;
  walkCode(body as t.Node, {
    enter(n) {
      if (!t.isJSXAttribute(n) || !t.isJSXIdentifier(n.name, { name: 'ref' }) || !t.isJSXExpressionContainer(n.value)) return;
      const holder = n.value;
      const value = unwrap(holder.expression);
      const put = (ref: string): void => {
        const id = t.identifier(ref);
        id.loc = value.loc;
        holder.expression = id;
      };
      if (t.isArrowFunctionExpression(value) || t.isFunctionExpression(value)) return void out.push({ fn: value, whole: value, replace: put });
      if (!t.isIdentifier(value) || !t.isBlockStatement(body) || reads(body, value.name) !== 1) return;
      const statement = body.body.find((s) => declares(s, value.name));
      const made = statement && functionIn(statement);
      if (!made) return;
      out.push({
        fn: made,
        whole: statement,
        replace(ref) {
          put(ref);
          body.body = body.body.filter((s) => s !== statement);
        },
      });
    },
  });
  return out;
}

function declares(s: t.Statement, name: string): boolean {
  if (t.isFunctionDeclaration(s)) return s.id?.name === name;
  return t.isVariableDeclaration(s) && s.declarations.length === 1 && t.isIdentifier(s.declarations[0]!.id, { name });
}

/** `function join(node) {}`, `const join = (node) => {}`, `const join = useCallback((node) => {}, [ref])`. */
function functionIn(s: t.Statement): AnyFunction | null {
  if (t.isFunctionDeclaration(s)) return s;
  const init = t.isVariableDeclaration(s) && s.declarations[0]!.init;
  const value = init && unwrap(init);
  if (!value) return null;
  const inner = t.isCallExpression(value) && /(^|\.)useCallback$/.test(calleeName(value)) && t.isExpression(value.arguments[0]) ? unwrap(value.arguments[0]) : value;
  return t.isArrowFunctionExpression(inner) || t.isFunctionExpression(inner) ? inner : null;
}

function calleeName(call: t.CallExpression): string {
  const { callee } = call;
  if (t.isIdentifier(callee)) return callee.name;
  return t.isMemberExpression(callee) && t.isIdentifier(callee.property) ? `.${callee.property.name}` : '';
}

/** The one ref of the component's own that is given the node beside the parent's, or the parent's when it is alone. */
function ownOf(fn: AnyFunction, parent: string, r: Reading): string | null {
  const [param] = fn.params;
  if (fn.params.length !== 1 || !t.isIdentifier(param) || fn.async || fn.generator) return null;
  const statements = t.isBlockStatement(fn.body) ? fn.body.body : [t.expressionStatement(fn.body)];
  const owns: string[] = [];
  const others = statements.filter((s) => {
    const own = ownAssignment(s, param.name);
    if (!own || own === parent) return true;
    owns.push(own);
    return false;
  });
  if (owns.length > 1 || !handsOn(others, parent, param.name, r)) return null;
  return owns[0] ?? parent;
}

/** `inner.current = node`: inner. */
function ownAssignment(s: t.Statement, node: string): string | null {
  const e = t.isExpressionStatement(s) ? unwrap(s.expression) : null;
  if (!t.isAssignmentExpression(e, { operator: '=' }) || !t.isIdentifier(unwrap(e.right), { name: node })) return null;
  const to = unwrap(e.left);
  if (!t.isMemberExpression(to) || !t.isIdentifier(to.property, { name: 'current' })) return null;
  const ref = unwrap(to.object);
  return t.isIdentifier(ref) ? ref.name : null;
}

/** The ways code gives an element to a ref that may be a function, an object or nothing. */
const WAYS = [
  `if (typeof REF === 'function') REF(NODE); else if (REF) REF.current = NODE;`,
  `if (typeof REF === 'function') REF(NODE); else if (REF != null) REF.current = NODE;`,
  `if (typeof REF === 'function') REF(NODE); else if (REF !== null) REF.current = NODE;`,
  `if (!REF) return; if (typeof REF === 'function') REF(NODE); else REF.current = NODE;`,
  `if (REF) { if (typeof REF === 'function') REF(NODE); else REF.current = NODE; }`,
];

function handsOn(statements: t.Statement[], ref: string, node: string, r: Reading): boolean {
  const [only] = statements;
  const call = statements.length === 1 && t.isExpressionStatement(only) ? unwrap(only.expression) : null;
  // `assignRef(ref, node)`, a helper of the file that does one of these
  if (t.isCallExpression(call) && t.isIdentifier(call.callee) && call.arguments.length === 2) {
    const [a, b] = call.arguments;
    const helper = r.file.functions.get(call.callee.name);
    const [p, v] = helper?.params ?? [];
    return !!helper && t.isIdentifier(a, { name: ref }) && t.isIdentifier(b, { name: node }) && t.isIdentifier(p) && t.isIdentifier(v) && t.isBlockStatement(helper.body) && isWay(helper.body.body, p.name, v.name);
  }
  return isWay(statements, ref, node);
}

function isWay(statements: t.Statement[], ref: string, node: string): boolean {
  const said = statements.map(withoutBlocks);
  return WAYS.some((way) => {
    const text = way.replaceAll('REF', ref).replaceAll('NODE', node);
    const { body } = parse(`function f() { ${text} }`).program;
    const wanted = (body[0] as t.FunctionDeclaration).body.body.map(withoutBlocks);
    return wanted.length === said.length && wanted.every((s, i) => sameCode(s, said[i]!));
  });
}

/** Braces around a single statement say nothing. */
function withoutBlocks(s: t.Statement): t.Statement {
  if (t.isBlockStatement(s) && s.body.length === 1) return withoutBlocks(s.body[0]!);
  if (!t.isIfStatement(s)) return s;
  return t.ifStatement(s.test, withoutBlocks(s.consequent), s.alternate ? withoutBlocks(s.alternate) : null);
}

/** How often a name of the component is read in a piece of it. No local hides one: the names are distinct by now (props.ts). */
function reads(piece: t.Node, name: string): number {
  let n = 0;
  walkCode(piece, { name: (x, place) => void (x.name === name && place.role !== 'declare' && n++) });
  return n;
}
