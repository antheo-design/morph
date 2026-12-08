import * as t from '@babel/types';
import type { AttrNode, TNode } from './model.js';
import { patternNames } from './lower.js';

/**
 * Markup that script code names. React lets a component keep elements in variables (`const icon = open ? <Up/> : null`),
 * render helpers (`const row = (step) => …`) and module constants (`const GEM = <svg/>`); a template has no such values.
 * Where the markup renders one, lowering writes its markup in place (or, for a helper with parameters, a `render` node
 * each target prints its own way). This module handles the other reads of those names: a test (`{icon && <b>{icon}</b>}`,
 * `!icon`, `icon == null`) needs only whether the value is there, which the same expression with every element
 * replaced by `true` gives exactly (an element is always truthy and never nullish). Any other read (an attribute value,
 * an argument) has no template form and is reported.
 */

export interface MarkupNames {
  /** the expression a markup-holding name stands for (a local's initializer, a module element), or null */
  valueOf: (name: string) => t.Expression | null;
  /** whether a free name holds markup (a local, a render helper, a module element or map) */
  holdsMarkup: (name: string) => boolean;
}

/** One read of a markup-holding name that a template cannot express. */
export interface MarkupRead {
  /** the markup-holding name, or '' for an element written in place */
  name: string;
  node: t.Node;
  /** the template's value node the read sits in (`{cell(r, c)}`), when it sits in one */
  holder?: Extract<TNode, { type: 'expr' }>;
}

const NULLISH = (e: t.Node): boolean => t.isNullLiteral(e) || t.isIdentifier(e, { name: 'undefined' });

/**
 * Rewrites the reads of markup-holding names in a template's expressions: tests get the value's presence, every other
 * read is returned (the caller reports it). Loop variables and function parameters that reuse a name shadow it.
 */
export function resolveMarkupReads(template: TNode, names: MarkupNames, shadowed: Iterable<string> = []): MarkupRead[] {
  const failed: MarkupRead[] = [];
  const presenceOf = (name: string, depth: number): t.Expression | null => {
    const value = names.valueOf(name);
    if (!value || depth > 6) return null;
    const copy = t.cloneNode(value, true);
    let ok = true;
    const out = fix(copy, true, new Set(), depth + 1, () => (ok = false));
    return ok ? out : null;
  };
  /** `truthy`: only the value's truthiness (and nullishness) is observed where `e` sits */
  const fix = (e: t.Expression, truthy: boolean, shadow: Set<string>, depth: number, fail: (name: string, node: t.Node) => void): t.Expression => {
    if (t.isJSXElement(e) || t.isJSXFragment(e)) {
      if (truthy) return t.booleanLiteral(true);
      fail('', e);
      return e;
    }
    if (t.isIdentifier(e)) {
      if (shadow.has(e.name) || !names.holdsMarkup(e.name)) return e;
      const presence = truthy ? presenceOf(e.name, depth) : null;
      if (presence) return presence;
      fail(e.name, e);
      return e;
    }
    if (t.isParenthesizedExpression(e) || t.isTSAsExpression(e) || t.isTSSatisfiesExpression(e) || t.isTSNonNullExpression(e)) {
      e.expression = fix(e.expression, truthy, shadow, depth, fail);
      return e;
    }
    if (t.isUnaryExpression(e) && e.operator === '!') {
      e.argument = fix(e.argument, true, shadow, depth, fail);
      return e;
    }
    if (t.isLogicalExpression(e)) {
      // `a && b`: a falsy `a` is the value, and a presence keeps every falsy value as it is
      e.left = fix(e.left, truthy || e.operator === '&&', shadow, depth, fail);
      e.right = fix(e.right, truthy, shadow, depth, fail);
      return e;
    }
    if (t.isConditionalExpression(e)) {
      e.test = fix(e.test, true, shadow, depth, fail);
      e.consequent = fix(e.consequent, truthy, shadow, depth, fail);
      e.alternate = fix(e.alternate, truthy, shadow, depth, fail);
      return e;
    }
    if (t.isBinaryExpression(e) && /^[!=]==?$/.test(e.operator) && t.isExpression(e.left) && (NULLISH(e.left) || NULLISH(e.right))) {
      e.left = fix(e.left, true, shadow, depth, fail);
      e.right = fix(e.right, true, shadow, depth, fail);
      return e;
    }
    walkValue(e, shadow, depth, fail);
    return e;
  };
  /** Any other expression: every markup name it reads is a value read, except in tests nested inside it. */
  const walkValue = (node: t.Node, shadow: Set<string>, depth: number, fail: (name: string, node: t.Node) => void): void => {
    let inner = shadow;
    if (t.isFunction(node)) {
      inner = new Set(shadow);
      for (const p of node.params) for (const n of patternNames(p)) inner.add(n);
      if (t.isBlockStatement(node.body)) for (const s of node.body.body) for (const n of Object.keys(t.getOuterBindingIdentifiers(s))) inner.add(n);
    }
    for (const key of t.VISITOR_KEYS[node.type] ?? []) {
      if ((t.isMemberExpression(node) || t.isOptionalMemberExpression(node)) && key === 'property' && !node.computed) continue;
      if ((t.isObjectProperty(node) || t.isObjectMethod(node)) && key === 'key' && !node.computed) continue;
      if (key === 'typeAnnotation' || key === 'returnType' || key === 'typeParameters') continue;
      const value: unknown = Reflect.get(node, key);
      const visit = (child: t.Node): t.Node => {
        if (t.isExpression(child) && !(t.isObjectProperty(node) && key === 'value' && node.shorthand)) return fix(child, false, inner, depth, fail);
        if (t.isExpression(child)) {
          // `{ icon }`: a shorthand property reads the name as a value
          if (t.isIdentifier(child) && !inner.has(child.name) && names.holdsMarkup(child.name)) fail(child.name, child);
          return child;
        }
        walkValue(child, inner, depth, fail);
        return child;
      };
      if (Array.isArray(value)) {
        for (let i = 0; i < value.length; i++) {
          const child: unknown = value[i];
          if (t.isNode(child)) value[i] = visit(child);
        }
      } else if (t.isNode(value)) Reflect.set(node, key, visit(value));
    }
  };
  const report = (name: string, node: t.Node): void => {
    failed.push({ name, node });
  };
  const expr = (e: t.Expression, truthy: boolean, shadow: Set<string>): t.Expression => fix(e, truthy, shadow, 0, report);
  const attrs = (list: AttrNode[], shadow: Set<string>): void => {
    for (const a of list) {
      if (a.kind === 'expr' || a.kind === 'spread' || a.kind === 'ref' || a.kind === 'style' || a.kind === 'html') a.expr = expr(a.expr, false, shadow);
      else if (a.kind === 'event') a.handler = expr(a.handler, false, shadow);
      else if (a.kind === 'slotProp') {
        if (a.when) a.when = expr(a.when, true, shadow);
        const inner = a.render ? new Set([...shadow, ...a.render.params.flatMap((p) => patternNames(p))]) : shadow;
        a.children.forEach((c) => node(c, inner));
      }
    }
  };
  const node = (n: TNode, shadow: Set<string>): void => {
    switch (n.type) {
      case 'expr': {
        const before = failed.length;
        n.expr = expr(n.expr, false, shadow);
        for (const r of failed.slice(before)) r.holder = n;
        return;
      }
      case 'element':
        attrs(n.attrs, shadow);
        if (n.motion) for (const [k, v] of Object.entries(n.motion)) n.motion[k] = expr(v, false, shadow);
        if (n.portal) n.portal = expr(n.portal, false, shadow);
        n.children.forEach((c) => node(c, shadow));
        return;
      case 'if':
        for (const b of n.branches) {
          if (b.test) b.test = expr(b.test, true, shadow);
          b.children.forEach((c) => node(c, shadow));
        }
        return;
      case 'for': {
        n.iterable = expr(n.iterable, false, shadow);
        const inner = new Set([...shadow, ...(n.item ? patternNames(n.item) : []), ...(n.index ? [n.index] : [])]);
        for (const l of n.locals) {
          for (const d of l.declarations) if (d.init) d.init = expr(d.init, false, inner);
          for (const x of patternNames(l)) inner.add(x);
        }
        if (n.key) n.key = expr(n.key, false, inner);
        n.children.forEach((c) => node(c, inner));
        return;
      }
      case 'render':
        n.args = n.args.map((a) => expr(a, false, shadow));
        return;
      case 'slot':
      {
        // (an argument that is an element the component built names its markup, the fallback node: MarkupArg)
        const markup = new Set((n.markup ?? []).map((m) => m.index));
        if (n.args) n.args = n.args.map((a, i) => (markup.has(i) ? a : expr(a, false, shadow)));
        n.fallback.forEach((c) => node(c, shadow));
        return;
      }
      case 'keyed':
        n.key = expr(n.key, false, shadow);
        n.children.forEach((c) => node(c, shadow));
        return;
      case 'presence':
        attrs(n.attrs, shadow);
        n.children.forEach((c) => node(c, shadow));
        return;
      case 'fragment':
        n.children.forEach((c) => node(c, shadow));
        return;
      case 'text':
      case 'unconverted':
        return;
    }
  };
  node(template, new Set(shadowed));
  return failed;
}
