import type { NodePath } from '@babel/traverse';
import * as t from '@babel/types';
import type { Listening } from './listeners.js';

/** What tells which key it was. */
const KEY = /^(?:key|code|keyCode|which)$/;
/** What an event is asked without saying which key it was. */
const OTHER = /^(?:metaKey|ctrlKey|shiftKey|altKey|repeat|isComposing|type|target|currentTarget|defaultPrevented|preventDefault|stopPropagation|stopImmediatePropagation|getModifierState|timeStamp)$/;
const ESCAPE = /^(?:Escape|Esc|27)$/;

/**
 * Whether a key listener may be waiting for Escape, which the back button of Android can be. It surely is not when every
 * key it asks for is written out and none of them is Escape; a key that is handed in (`event.key === shortcut`), or an
 * event that is handed on, can be any.
 */
export function mayHearEscape({ path }: Listening): boolean {
  const listener = functionOf(path.get('arguments')[1] as NodePath | undefined);
  if (!listener) return true;
  const event = (listener.get('params') as NodePath[])[0];
  if (!event) return false;
  if (event.isObjectPattern()) {
    return event.node.properties.some((p) => {
      if (t.isRestElement(p) || !t.isIdentifier(p.key)) return true;
      if (!KEY.test(p.key.name)) return false;
      const value = t.isAssignmentPattern(p.value) ? p.value.left : p.value;
      return !t.isIdentifier(value) || !isWrittenOut(listener, value.name);
    });
  }
  if (!event.isIdentifier()) return true;
  return referencesOf(listener, event.node.name).some((use) => {
    const { parentPath } = use;
    if ((!parentPath?.isMemberExpression() && !parentPath?.isOptionalMemberExpression()) || use.key !== 'object') return !isTypeOnly(use);
    const { property, computed } = parentPath.node;
    if (computed || !t.isIdentifier(property)) return true;
    return KEY.test(property.name) ? !isCompared(parentPath) : !OTHER.test(property.name);
  });
}

function functionOf(path: NodePath | undefined): NodePath<t.Function> | null {
  let at = path;
  if (at?.isIdentifier()) {
    const binding = at.scope.getBinding(at.node.name);
    if (!binding?.constant) return null;
    at = binding.path.isVariableDeclarator() ? (binding.path.get('init') as NodePath) : binding.path;
  }
  // useCallback(function, …)
  if (at?.isCallExpression() && t.isIdentifier(at.node.callee, { name: 'useCallback' })) at = at.get('arguments')[0];
  return at?.isFunction() ? at : null;
}

const referencesOf = (fn: NodePath<t.Function>, name: string): NodePath[] => fn.scope.getBinding(name)?.referencePaths ?? [];
const isTypeOnly = (use: NodePath): boolean => use.parentPath?.isTSTypeQuery() ?? false;
const isWrittenOut = (fn: NodePath, name: string): boolean => (fn.scope.getBinding(name)?.referencePaths ?? []).every(isCompared);

/** Whether a key is only ever compared with keys that are written out and are not Escape. */
function isCompared(value: NodePath): boolean {
  const { parentPath: parent, key } = value;
  if (!parent) return false;
  if ((parent.isMemberExpression() || parent.isOptionalMemberExpression()) && key === 'object') {
    const { property } = parent.node;
    const name = t.isIdentifier(property) ? property.name : '';
    // event.key.toLowerCase(), event.key.length
    if (name === 'length') return true;
    const call = parent.parentPath;
    return /^to(?:Lower|Upper)Case$/.test(name) && !!call && (call.isCallExpression() || call.isOptionalCallExpression()) && isCompared(call);
  }
  if (parent.isBinaryExpression()) return /^[!=]==?$/.test(parent.node.operator) && isOther(key === 'left' ? parent.node.right : parent.node.left);
  if (parent.isSwitchStatement()) return key === 'discriminant' && parent.node.cases.every((c) => !c.test || isOther(c.test));
  if (parent.isCallExpression() && value.listKey === 'arguments') {
    const { callee } = parent.node;
    return t.isMemberExpression(callee) && t.isIdentifier(callee.property, { name: 'includes' }) && t.isArrayExpression(callee.object) && callee.object.elements.every((e) => !!e && isOther(e));
  }
  if (parent.isVariableDeclarator() && t.isIdentifier(parent.node.id)) {
    const binding = parent.scope.getBinding(parent.node.id.name);
    return !!binding?.constant && binding.referencePaths.every(isCompared);
  }
  return false;
}

const isOther = (node: t.Node): boolean => (t.isStringLiteral(node) || t.isNumericLiteral(node)) && !ESCAPE.test(String(node.value));
