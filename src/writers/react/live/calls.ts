import * as t from '@babel/types';
import { asNeutral } from '../../../form/calls.js';
import type { FormComponent, FormHook } from '../../../form/types.js';
import { atOf } from '../../../form/at.js';
import { walkComponent, walkHook, type CodeVisitor } from '../../../form/walk.js';
import { needsFunction } from './constants.js';
import type { Helpers } from './helpers.js';
import type { Asked } from './remedy.js';

/** Says the neutral calls (form/calls.ts) in React's words: with a function of the file where React has none of its own. */
export function calls(of: FormComponent | FormHook, asked: Asked, helpers: Helpers): void {
  let afterView: string | null = null;
  const v: CodeVisitor = {
    leave(n, place) {
      if (!t.isCallExpression(n) || !t.isIdentifier(n.callee) || !n.callee.name.startsWith('$')) return;
      const [first, second] = n.arguments as t.Expression[];
      if (asNeutral(n, 'text')) place.replace(helpers.call('toText', first!));
      if (asNeutral(n, 'class')) place.replace(!second && t.isStringLiteral(first) ? first : (joinedNames(n.arguments as t.Expression[], of) ?? helpers.call('classes', ...(n.arguments as t.Expression[]))));
      if (asNeutral(n, 'style')) place.replace(!second && t.isObjectExpression(first) ? first : helpers.call('styles', ...(n.arguments as t.Expression[])));
      if (asNeutral(n, 'looseEqual')) place.replace(helpers.call('looseEqual', first!, second!));
      if (asNeutral(n, 'looseNumber')) place.replace(helpers.call('toNumber', first!));
      if (asNeutral(n, 'items')) place.replace(helpers.call('itemsOf', first!));
      if (asNeutral(n, 'composing')) place.replace(t.memberExpression(t.memberExpression(first!, t.identifier('nativeEvent')), t.identifier('isComposing')));
      if (asNeutral(n, 'afterView')) {
        afterView ??= asked.names.fresh('afterView');
        place.replace(t.callExpression(t.identifier(afterView), n.arguments));
      }
      if (asNeutral(n, 'initial')) {
        const cell = asked.names.fresh('first');
        of.names.set(cell, 'cell');
        firsts.push({ kind: 'cell', name: cell, init: first!, lazy: needsFunction(first!, of), type: null, at: atOf(n, asked.file) });
        place.replace(t.identifier(cell));
      }
      if (asNeutral(n, 'cell')) asked.refuse('react-cell-handed', 'A state itself is handed to code that may write it. In React a value and its setter are two things; give that code both.', atOf(n, asked.file));
    },
  };
  const firsts: Extract<FormComponent['steps'][number], { kind: 'cell' }>[] = [];
  if ('view' in of) walkComponent(of, v);
  else walkHook(of, v);
  for (const cell of firsts) {
    // in front of the step that needs it, which comes after everything it reads itself
    const at = of.steps.findIndex((s) => s.kind !== 'cell' && Object.values(s).some((x) => mentions(x, cell.name)));
    of.steps.splice(at < 0 ? of.steps.length : at, 0, cell);
  }
  if (afterView) {
    const name: string = afterView;
    of.names.set(name, 'hook');
    of.steps.unshift({ kind: 'hook', names: [name], pattern: t.identifier(name), call: helpers.call('useAfterView'), at: of.at });
  }
}

/**
 * `['box', isOpen && 'open', className].filter(Boolean).join(' ')`: how a person joins class names that are texts or nothing.
 * Null where a part may be a list, an object or `true`, which only a function sorts out.
 */
function joinedNames(parts: readonly t.Expression[], of: FormComponent | FormHook): t.Expression | null {
  const isAsked = (n: t.Expression): boolean => t.isUnaryExpression(n, { operator: '!' }) || (t.isBinaryExpression(n) && /^([!=]==?|[<>]=?)$/.test(n.operator));
  const isTextOrNothing = (n: t.Expression): boolean => {
    if (t.isStringLiteral(n) || t.isTemplateLiteral(n) || t.isNullLiteral(n) || t.isIdentifier(n, { name: 'undefined' })) return true;
    if (t.isConditionalExpression(n)) return isTextOrNothing(n.consequent) && isTextOrNothing(n.alternate);
    // a number before && would show as the class "0" or "NaN" in neither: filter takes both out
    if (t.isLogicalExpression(n, { operator: '&&' })) return isTextOrNothing(n.right) && (isAsked(n.left) || t.isIdentifier(n.left) || t.isMemberExpression(n.left));
    // React types it as a text
    return t.isIdentifier(n, { name: 'className' }) && of.names.get('className') === 'prop';
  };
  if (!parts.length || !parts.every(isTextOrNothing)) return null;
  const kept = t.callExpression(t.memberExpression(t.arrayExpression([...parts]), t.identifier('filter')), [t.identifier('Boolean')]);
  return t.callExpression(t.memberExpression(kept, t.identifier('join')), [t.stringLiteral(' ')]);
}

function mentions(value: unknown, name: string): boolean {
  if (!value || typeof value !== 'object') return false;
  let found = false;
  for (const node of Array.isArray(value) ? value : [value]) if (node && typeof node === 'object' && 'type' in node) t.traverseFast(node as t.Node, (n) => void (t.isIdentifier(n, { name }) && (found = true)));
  return found;
}
