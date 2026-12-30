import * as t from '@babel/types';
import type { FormUnit } from '../../form/types.js';
import { walkUnit } from '../../form/walk.js';
import { helperFile } from './parts.js';

/**
 * Code of a page writes looks onto an element by hand: `el.dataset.open = ''`, `el.style.setProperty('--x', '4px')`. A
 * phone has no style sheet that reads them, so Morph gives each text its component knows a number and writes that with a
 * helper (`write(el, 'data-open', [1])`). Both are put as one and the same sentence, "this name is written on this
 * element", so where, when and to what it is written is compared. What is written is a look, and the report says so.
 */

type Call = t.CallExpression | t.OptionalCallExpression;
const isCall = (n: t.Node | null | undefined): n is Call => t.isCallExpression(n) || t.isOptionalCallExpression(n);
const isMember = (n: t.Node | null | undefined): n is t.MemberExpression | t.OptionalMemberExpression => t.isMemberExpression(n) || t.isOptionalMemberExpression(n);
const nameIn = (n: t.MemberExpression | t.OptionalMemberExpression): string | null => (!n.computed ? (t.isIdentifier(n.property) ? n.property.name : null) : t.isStringLiteral(n.property) ? n.property.value : null);

/** The names a phone's files write: `data-…` and variables of the style. */
export function namesByHand(units: readonly FormUnit[]): Set<string> {
  const names = new Set<string>();
  for (const unit of units) {
    const helper = writerOf(unit);
    if (helper === null) continue;
    walkUnit(unit, {
      enter(n) {
        const name = isCall(n) && t.isIdentifier(n.callee, { name: helper }) ? n.arguments[1] : null;
        if (t.isStringLiteral(name) && /^(?:data-|--)/.test(name.value)) names.add(name.value);
      },
    });
  }
  return names;
}

const writerOf = (unit: FormUnit): string | null => unit.imports.find((i) => i.imported === 'write' && helperFile(i.from) === 'element-hand')?.local ?? null;

/** Puts what one file writes by hand as that sentence. Only a statement of its own is one: code that uses what a write gives stays as it is. */
export function asHandWrites(unit: FormUnit, names: ReadonlySet<string>, written: Set<string>): void {
  if (!names.size) return;
  const helper = writerOf(unit);
  walkUnit(unit, {
    leave(n, place) {
      if (!t.isExpressionStatement(n)) return;
      const found = helper !== null ? byHelper(n.expression, helper) : byPage(n.expression);
      if (!found || !names.has(found.name)) return;
      written.add(found.name);
      const says = t.optionalCallExpression(t.optionalMemberExpression(found.on, t.identifier('setAttribute'), false, true), [t.stringLiteral(found.name), t.stringLiteral('')], false);
      place.replace({ ...t.expressionStatement({ ...says, loc: n.expression.loc }), loc: n.loc });
    },
  });
}

interface Write {
  on: t.Expression;
  name: string;
}

function byHelper(n: t.Expression, helper: string): Write | null {
  if (!isCall(n) || !t.isIdentifier(n.callee, { name: helper })) return null;
  const [on, name] = n.arguments;
  return t.isExpression(on) && t.isStringLiteral(name) ? { on, name: name.value } : null;
}

function byPage(n: t.Expression): Write | null {
  if (t.isAssignmentExpression(n, { operator: '=' })) return inData(n.left);
  if (t.isUnaryExpression(n, { operator: 'delete' })) return inData(n.argument);
  if (!isCall(n) || !isMember(n.callee)) return null;
  const method = nameIn(n.callee);
  const [name] = n.arguments;
  if (!t.isStringLiteral(name)) return null;
  if (method === 'setAttribute' || method === 'removeAttribute' || method === 'toggleAttribute') return { on: n.callee.object as t.Expression, name: name.value };
  const { object } = n.callee;
  return (method === 'setProperty' || method === 'removeProperty') && isMember(object) && nameIn(object) === 'style' ? { on: object.object as t.Expression, name: name.value } : null;
}

/** `el.dataset.isOpen` is the attribute `data-is-open`. */
function inData(n: t.Node): Write | null {
  if (!isMember(n) || !isMember(n.object) || nameIn(n.object) !== 'dataset') return null;
  const key = nameIn(n);
  return key === null ? null : { on: n.object.object as t.Expression, name: `data-${key.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}` };
}
