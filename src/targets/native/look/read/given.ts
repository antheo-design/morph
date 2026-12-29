import * as t from '@babel/types';
import { bare, valueOfAttribute, type FileView, type SourceElement } from '../../elements/file.js';
import type { StyleTree } from '../engine.js';
import type { Subject } from '../world.js';
import { calledWith, codeKey, outward, placeOf, type Place } from './place.js';
import type { LookElement } from './tree.js';

/**
 * What the style of a component's root comes to in one place that uses it: what it asks of its props is asked of what it
 * is given there. `wide && 'col-span-2'` of `<Tile wide />` is `col-span-2`, and of `<Tile wide={one.big} />` it hangs on
 * `one.big`. Null when it asks something that only the component itself knows.
 */
export function asGiven(tree: StyleTree, fn: t.Function, root: LookElement, view: FileView, source: SourceElement): StyleTree | null {
  const inside = root.file && root.source && placeOf(root.file.view, scopeOf(fn, root) ?? root.source.scope);
  const from = placeOf(view, source.scope);
  const props = propsOf(source.node.openingElement);
  const place = inside && props && calledWith(fn, inside, [props], from);
  return place ? settle(tree, place, from) : null;
}

const scopeOf = (fn: t.Function, { source }: LookElement): LookElement['source'] extends infer S ? (S extends { scope: infer C } ? C : never) | undefined : never => source?.path.findParent((p) => p.node === fn)?.scope;

/** The attributes of an element as the object its component is called with. */
function propsOf({ attributes }: t.JSXOpeningElement): t.ObjectExpression | null {
  const properties: (t.ObjectProperty | t.SpreadElement)[] = [];
  for (const one of attributes) {
    if (t.isJSXSpreadAttribute(one)) {
      properties.push(t.spreadElement(one.argument));
      continue;
    }
    if (!t.isJSXAttribute(one) || !t.isJSXIdentifier(one.name)) return null;
    const { name } = one.name;
    if (name === 'key' || name === 'ref') continue;
    properties.push(t.objectProperty(t.isValidIdentifier(name) ? t.identifier(name) : t.stringLiteral(name), valueOfAttribute(one)));
  }
  return t.objectExpression(properties);
}

function settle(tree: StyleTree, place: Place, from: Place): StyleTree | null {
  if ('value' in tree) return tree;
  const { question } = tree;
  const both = (asked: typeof question): StyleTree | null => {
    const [yes, no] = [settle(tree.yes, place, from), settle(tree.no, place, from)];
    return yes && no && { question: asked, yes, no };
  };
  if (question.kind === 'state') return null;
  if (question.kind === 'equals') {
    const code = seen(question.subject.code, place);
    if (!code) return null;
    if (t.isStringLiteral(code) || t.isNumericLiteral(code) || isNothing(code)) return settle(String('value' in code ? code.value : undefined) === question.value ? tree.yes : tree.no, place, from);
    const { number, all } = question.subject;
    const key = codeKey(code, from);
    const subject: Subject = { key, code, all, table: null, ...(number ? { number } : {}) };
    return both({ kind: 'equals', key: `${key} is ${question.value}`, subject, value: question.value });
  }
  if (question.kind !== 'test') return both(question);
  if (question.said) {
    const is = saidIn(question.code, question.said, place);
    return is === null ? null : settle(is ? tree.yes : tree.no, place, from);
  }
  if (question.within) return null;
  const code = seen(question.code, place);
  if (!code) return null;
  const known = t.isBooleanLiteral(code) || t.isStringLiteral(code) || t.isNumericLiteral(code) ? !!code.value : t.isNullLiteral(code) || isNothing(code) ? false : null;
  return known === null ? both({ kind: 'test', key: codeKey(code, from), code }) : settle(known ? tree.yes : tree.no, place, from);
}

/** Whether what is given is written to have a class, or an attribute with a value; null when nobody can read it. */
function saidIn(code: t.Expression, { name, value }: { name: string; value: string | null }, place: Place): boolean | null {
  if (name === 'class') {
    const given = seen(code, place);
    if (!given) return null;
    return isNothing(given) ? false : t.isStringLiteral(given) ? given.value.split(/\s+/).includes(value ?? '') : null;
  }
  if (!t.isArrayExpression(code) || name === 'tag') return null;
  let is = false;
  for (const one of code.elements) {
    const given = t.isExpression(one) ? seen(one, place) : null;
    if (!given || !t.isObjectExpression(given)) return null;
    for (const property of given.properties) {
      if (!t.isObjectProperty(property) || property.computed) return null;
      const key = t.isIdentifier(property.key) ? property.key.name : t.isStringLiteral(property.key) ? property.key.value : null;
      if (key !== name) continue;
      const own = t.isExpression(property.value) ? bare(property.value) : null;
      if (!t.isStringLiteral(own) && !t.isBooleanLiteral(own) && !t.isNumericLiteral(own)) return null;
      is = value === null || String(own.value) === value;
    }
  }
  return is;
}

const isNothing = (code: t.Expression): boolean => t.isIdentifier(code, { name: 'undefined' });

/** An expression of the component as it reads where that is used; null when it has a name in it that is not known there. */
function seen(code: t.Expression, place: Place): t.Expression | null {
  let isKnown = true;
  if (place.called?.from.view !== place.view) {
    t.traverseFast(code, (one) => {
      const binding = t.isIdentifier(one) ? place.scope.getBinding(one.name) : undefined;
      if (binding && binding.scope === place.view.program.scope) isKnown = false;
    });
  }
  const made = isKnown ? outward(code, place) : null;
  return made && bare(made);
}
