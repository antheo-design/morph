import * as t from '@babel/types';
import type { ComponentIR, ElementNode, TNode } from '../../ir/model.js';
import { generate } from '../../analyzer/parse.js';
import { childNodes, replaceChildren } from './walk.js';


/**
 * Angular's strict template check does not narrow a call: after `@if (label())`, `label().length` is still "possibly
 * undefined", and so is `accent()[0]` after `typeof accent() === 'string' || !accent() ? …`. React read a value once per
 * render, so the template reads such a value once too, as a `@let` (which the check narrows like a local).
 *
 * The bindings of a component that its template both tests (a branch test, a condition, the left of `&&` / `||` /
 * `??`, `typeof`, `!`, a comparison) and reads more than once: these are the ones a narrowing must survive.
 * `written` gives the markup a child component is written in place as, which reads what it is handed.
 */
export function narrowedBindings(comp: ComponentIR, written: (n: ElementNode) => TNode[] | null = () => null): Map<string, 'self' | 'member'> {
  const reads = new Map<string, number>();
  /** values (a binding, or a member path of one: `lead.breakdown`) a test looks at */
  const tested = new Set<string>();
  /** values read where a narrowed type matters: a member's object, a callee, an argument, a bound attribute's value */
  const used = new Set<string>();
  const nameOf = (n: t.Node): string | null => (t.isIdentifier(n) ? (comp.refs.get(n) ?? null) : null);
  const pathOf = (n: t.Node): string | null => {
    if (t.isIdentifier(n)) return nameOf(n);
    if ((t.isMemberExpression(n) || t.isOptionalMemberExpression(n)) && !n.computed && t.isIdentifier(n.property)) {
      const base = pathOf(n.object);
      return base ? `${base}.${n.property.name}` : null;
    }
    return null;
  };
  const markTested = (e: t.Node | null | undefined): void => {
    if (!e) return;
    const own = pathOf(e);
    if (own) tested.add(own);
    t.traverseFast(e, (n) => {
      const p = pathOf(n);
      if (p) tested.add(p);
    });
  };
  const markUsed = (n: t.Node): void => {
    const p = pathOf(n);
    if (p) used.add(p);
  };
  const visitExpr = (e: t.Node, bound = false): void => {
    if (bound) markUsed(e);
    t.traverseFast(e, (n) => {
      const name = nameOf(n);
      if (name) reads.set(name, (reads.get(name) ?? 0) + 1);
      if (t.isMemberExpression(n)) markUsed(n.object);
      if (t.isCallExpression(n)) markUsed(n.callee);
      if (t.isCallExpression(n) || t.isOptionalCallExpression(n)) for (const a of n.arguments) markUsed(a);
      // a value placed in an object (`{ earned }`, a call's options) keeps its narrowed type there too
      if (t.isObjectProperty(n) && t.isExpression(n.value)) markUsed(n.value);
      // and an operand of arithmetic or an ordering (`to - now`, `now < from`): null there is a type error
      if (t.isBinaryExpression(n) && !['==', '!=', '===', '!==', 'in', 'instanceof'].includes(n.operator)) {
        markUsed(n.left);
        markUsed(n.right);
      }
      if (t.isConditionalExpression(n) || t.isIfStatement(n)) markTested(n.test);
      else if (t.isLogicalExpression(n)) markTested(n.left);
      else if (t.isUnaryExpression(n) && (n.operator === 'typeof' || n.operator === '!')) markTested(n.argument);
      else if (t.isBinaryExpression(n) && ['==', '!=', '===', '!=='].includes(n.operator)) {
        markTested(n.left);
        markTested(n.right);
      }
    });
  };
  const visit = (n: TNode): void => {
    switch (n.type) {
      case 'expr':
        visitExpr(n.expr);
        return;
      case 'element': {
        const inPlace = written(n);
        if (inPlace) {
          inPlace.forEach(visit);
          return;
        }
        for (const a of n.attrs) {
          if (a.kind === 'expr' || a.kind === 'style' || a.kind === 'html' || a.kind === 'spread') visitExpr(a.expr, a.kind === 'expr');
          // a handler written in the template reads the snapshot too
          else if (a.kind === 'event') visitExpr(a.handler);
          else if (a.kind === 'slotProp') a.children.forEach(visit);
        }
        n.children.forEach(visit);
        return;
      }
      case 'if':
        for (const b of n.branches) {
          if (b.test) {
            visitExpr(b.test);
            markTested(b.test);
          }
          b.children.forEach(visit);
        }
        return;
      case 'for':
        visitExpr(n.iterable);
        for (const l of n.locals) visitExpr(l);
        n.children.forEach(visit);
        return;
      case 'slot':
        n.fallback.forEach(visit);
        return;
      case 'keyed':
        visitExpr(n.key);
        n.children.forEach(visit);
        return;
      case 'fragment':
      case 'presence':
        n.children.forEach(visit);
        return;
      default:
        return;
    }
  };
  visit(comp.template);
  const out = new Map<string, 'self' | 'member'>();
  for (const p of tested) {
    if (!used.has(p)) continue;
    const root = p.split('.')[0] ?? p;
    if ((reads.get(root) ?? 0) < 2) continue;
    // a member narrowed (`lead.breakdown`) needs the snapshot whatever the value's own type; the value itself only when
    // its type can narrow
    if (p !== root) out.set(root, 'member');
    else if (!out.has(root)) out.set(root, 'self');
  }
  return out;
}

/** `this.m()` (a signal read in class code), for members in `members`: the member's name, else null. */
export function signalRead(n: t.Node, members: ReadonlyMap<string, string>): string | null {
  if (!t.isCallExpression(n) || n.arguments.length || !t.isMemberExpression(n.callee) || !t.isThisExpression(n.callee.object) || n.callee.computed || !t.isIdentifier(n.callee.property)) return null;
  return members.has(n.callee.property.name) ? n.callee.property.name : null;
}

/** Whether an expression is a constant any file can write (literals, and arrays and objects of them). */
export function isConstant(e: t.Node): boolean {
  if (t.isStringLiteral(e) || t.isNumericLiteral(e) || t.isBooleanLiteral(e) || t.isNullLiteral(e)) return true;
  if (t.isTemplateLiteral(e)) return !e.expressions.length;
  if (t.isUnaryExpression(e) && (e.operator === '-' || e.operator === '+')) return t.isNumericLiteral(e.argument);
  if (t.isArrayExpression(e)) return e.elements.every((x) => x !== null && isConstant(x));
  if (t.isObjectExpression(e)) return e.properties.every((p) => t.isObjectProperty(p) && !p.computed && isConstant(p.value));
  if (t.isTSAsExpression(e) || t.isTSSatisfiesExpression(e)) return isConstant(e.expression);
  return false;
}

/** The names an expression reads that the template declares (loop rows, `@let`s), in first-read order. */
export function templateNames(e: t.Node, inScope: (name: string) => boolean): string[] {
  const out: string[] = [];
  const visit = (n: t.Node, parent: t.Node | null, shadow: ReadonlySet<string>): void => {
    if (t.isTSType(n) || t.isTSTypeAnnotation(n)) return;
    if (t.isIdentifier(n)) {
      if (parent && (t.isMemberExpression(parent) || t.isOptionalMemberExpression(parent)) && parent.property === n && !parent.computed) return;
      if (parent && t.isObjectProperty(parent) && parent.key === n && !parent.computed && !parent.shorthand) return;
      if (!shadow.has(n.name) && inScope(n.name) && !out.includes(n.name)) out.push(n.name);
      return;
    }
    let inner = shadow;
    if (t.isFunction(n)) {
      const own = new Set(shadow);
      for (const p of n.params) for (const name of Object.keys(t.getBindingIdentifiers(p, false))) own.add(name);
      inner = own;
    }
    for (const c of childNodes(n)) if (!(t.isFunction(n) && c.key === 'params')) visit(c.node, n, inner);
  };
  visit(e, null, new Set());
  return out;
}

/** A class member name from a hint (`aria-label` → `ariaLabel`, `class` → `classes`). */
export function memberName(hint: string): string {
  const camel = hint.replace(/^[^A-Za-z_$]+/, '').replace(/[^\w$]+(\w)/g, (_, c: string) => c.toUpperCase()).replace(/[^\w$]/g, '');
  if (!camel) return 'value';
  const name = camel.charAt(0).toLowerCase() + camel.slice(1);
  return /^(class|for|if|in|new|this|default|function|style)$/.test(name) ? `${name}Value` : name;
}

const CLOCK_OR_DOM = new Set(['window', 'document', 'navigator', 'location', 'localStorage', 'sessionStorage', 'performance', 'getComputedStyle', 'matchMedia', 'innerWidth', 'innerHeight', 'devicePixelRatio']);

/**
 * Whether a class-form expression may be a `computed()`: it reads at least one signal (`this.m()`), and nothing whose
 * changes a signal does not see: a plain field's value (a ref's `current`), the clock (`Date.now()`, `new Date()`,
 * `Math.random()`), the DOM.
 */
export function tracksAll(e: t.Node, signals: ReadonlySet<string>): boolean {
  let reads = false;
  let untracked = false;
  const visit = (n: t.Node, parent: t.Node | null): void => {
    if (t.isMemberExpression(n) && t.isThisExpression(n.object) && !n.computed && t.isIdentifier(n.property)) {
      const called = !!parent && t.isCallExpression(parent) && parent.callee === n;
      if (signals.has(n.property.name) && called && !parent.arguments.length) reads = true;
      else if (!called) untracked = true;
    }
    if (t.isIdentifier(n) && CLOCK_OR_DOM.has(n.name) && !(parent && (t.isMemberExpression(parent) || t.isOptionalMemberExpression(parent)) && parent.property === n && !parent.computed)) untracked = true;
    if (t.isNewExpression(n) && t.isIdentifier(n.callee, { name: 'Date' }) && !n.arguments.length) untracked = true;
    if (t.isCallExpression(n) && t.isMemberExpression(n.callee) && t.isIdentifier(n.callee.object) && t.isIdentifier(n.callee.property)) {
      const call = `${n.callee.object.name}.${n.callee.property.name}`;
      if (call === 'Date.now' || call === 'Math.random') untracked = true;
    }
    for (const c of childNodes(n)) visit(c.node, n);
  };
  visit(e, null);
  return reads && !untracked;
}

/** Whether an expression asserts a type (`x as T`, `x satisfies T`), which a template drops (`as const` included). */
export function assertsType(e: t.Node): boolean {
  let found = false;
  t.traverseFast(e, (n) => {
    if (t.isTSAsExpression(n) || t.isTSSatisfiesExpression(n) || t.isTSTypeAssertion(n)) found = true;
  });
  return found;
}

/** A function type's shape: whether it may be absent (`(() => void) | undefined`) and whether it takes an argument. */
export function functionShape(type: t.TSType | null): { optional: boolean; takes: boolean } | null {
  if (!type) return null;
  const bare = (x: t.TSType): t.TSType => (t.isTSParenthesizedType(x) ? bare(x.typeAnnotation) : x);
  const root = bare(type);
  const parts = (t.isTSUnionType(root) ? root.types : [root]).map(bare);
  const fns = parts.filter((p): p is t.TSFunctionType => t.isTSFunctionType(p));
  // a named handler type (`MouseEventHandler<HTMLAnchorElement> | undefined`): it takes the event, and may be absent
  if (!fns.length && parts.length === 2 && parts.some((p) => t.isTSUndefinedKeyword(p)) && parts.some((p) => t.isTSTypeReference(p) && t.isIdentifier(p.typeName) && /Handler$/.test(p.typeName.name))) return { optional: true, takes: true };
  if (fns.length !== 1) return null;
  const rest = parts.filter((p) => !t.isTSFunctionType(p));
  if (!rest.every((p) => t.isTSUndefinedKeyword(p) || t.isTSNullKeyword(p))) return null;
  return { optional: rest.length > 0, takes: (fns[0]?.parameters.length ?? 0) > 0 };
}

/** A template expression as text: objects and arrays on one line (the formatter breaks them only where they are long). */
export function printTemplate(node: t.Node): string {
  return generate(node, { jsescOption: { quotes: 'single', minimal: true }, concise: true, retainLines: false, comments: false }).code;
}

/** Types taken out of an expression for a template, except the non-null assertion (`cached!.id`), which templates keep. */
export function templateTypes(node: t.Expression): t.Expression {
  t.traverseFast(node, (n) => {
    if (t.isIdentifier(n) && n.typeAnnotation) n.typeAnnotation = null;
    if ((t.isArrowFunctionExpression(n) || t.isFunctionExpression(n)) && (n.returnType || n.typeParameters)) {
      n.returnType = null;
      n.typeParameters = null;
    }
    if ((t.isCallExpression(n) || t.isNewExpression(n)) && n.typeParameters) n.typeParameters = null;
    if ((t.isObjectPattern(n) || t.isArrayPattern(n) || t.isAssignmentPattern(n) || t.isRestElement(n)) && 'typeAnnotation' in n && n.typeAnnotation) n.typeAnnotation = null;
  });
  // the assertions themselves, innermost first
  const unwrapAs = (n: t.Node): t.Node => {
    replaceChildren(n, unwrapAs);
    return t.isTSAsExpression(n) || t.isTSSatisfiesExpression(n) || t.isTSTypeAssertion(n) ? n.expression : n;
  };
  const out = unwrapAs(node);
  return t.isExpression(out) ? out : node;
}
