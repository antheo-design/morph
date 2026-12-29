import type { Binding, NodePath } from '@babel/traverse';
import * as t from '@babel/types';
import { handlerOf } from './escapes.js';

const ESCAPE = /\bEsc(?:ape)?\b|\b27\b/i;
const KEY = /^(?:key|code|keyCode|which)$/;

type Given = ReadonlyMap<Binding, NodePath>;

/**
 * Whether a key listener may do something for Escape, as far as its code tells. It is followed from the event to everything
 * its key is compared with, through the functions the event is handed to and back to the values they were given:
 * `matches(e, hotkey)` with `hotkey = 'Alt+T'` never means Escape. What cannot be followed may.
 */
export function mayMeanEscape(listener: NodePath): boolean {
  const handler = handlerOf(listener);
  if (!handler) return true;
  if (onlyNotes(handler)) return false;
  const search = new Search();
  search.enter(handler, 0, new Map());
  return !search.readsKey || !search.isKnown || search.values.some((value) => ESCAPE.test(value));
}

/** `() => (byKey.current = true)`: what notes that a key was pressed, whichever it is, closes nothing. */
function onlyNotes(handler: NodePath<t.Function>): boolean {
  const { body } = handler.node;
  const steps = t.isBlockStatement(body) ? body.body.map((one) => (t.isExpressionStatement(one) ? one.expression : one)) : [body];
  return steps.length > 0 && steps.every((one) => t.isAssignmentExpression(one, { operator: '=' }) && t.isMemberExpression(one.left) && t.isIdentifier(one.left.property, { name: 'current' }) && t.isLiteral(one.right));
}

class Search {
  /** what the key is compared with, and what that is made of */
  readonly values: string[] = [];
  readsKey = false;
  isKnown = true;
  readonly #seen = new Set<t.Node>();

  /** A function whose parameter `index` is the event. */
  enter(fn: NodePath<t.Function>, index: number, given: Given): void {
    if (this.#seen.has(fn.node)) return;
    this.#seen.add(fn.node);
    const param = fn.get('params')[index];
    if (param) this.#named(param as NodePath, false, given);
  }

  /** The names an event or its key goes by from here on. */
  #named(id: NodePath, isKey: boolean, given: Given): void {
    if (id.isIdentifier()) {
      const binding = id.scope.getBinding(id.node.name);
      if (!binding?.constant) this.isKnown = false;
      else for (const use of binding.referencePaths) this.#used(use, isKey, given);
    } else if (id.isObjectPattern() && !isKey) {
      for (const one of id.get('properties')) {
        if (!one.isObjectProperty() || one.node.computed || !t.isIdentifier(one.node.key)) this.isKnown = false;
        else if (KEY.test(one.node.key.name)) this.#named(one.get('value') as NodePath, true, given);
      }
    } else this.isKnown = false;
  }

  /** One place where the event, or its key, is used. */
  #used(use: NodePath, isKey: boolean, given: Given): void {
    const around = use.parentPath;
    if (!around) return;
    if (around.isMemberExpression() || around.isOptionalMemberExpression()) {
      if (use.key === 'property') return this.#made(around.get('object') as NodePath, given);
      const { property, computed } = around.node;
      if (!isKey) {
        // `e.preventDefault()`, `e.altKey`
        if (computed || !t.isIdentifier(property)) this.isKnown = false;
        else if (KEY.test(property.name)) this.#used(around, true, given);
        return;
      }
      const call = around.parentPath;
      if ((!call?.isCallExpression() && !call?.isOptionalCallExpression()) || around.key !== 'callee') return void (this.isKnown = false);
      // `e.key.toLowerCase()`, `e.key.startsWith('Arrow')`
      for (const one of call.get('arguments') as NodePath[]) this.#made(one, given);
      if (!call.node.arguments.length) this.#used(call, true, given);
      else this.readsKey = true;
      return;
    }
    if (isKey) this.readsKey = true;
    if (around.isVariableDeclarator()) return this.#named(around.get('id') as NodePath, isKey, given);
    if (around.isCallExpression() && use.listKey === 'arguments') return this.#handed(around, use, isKey, given);
    if (isKey && around.isBinaryExpression()) return this.#made(around.get(use.key === 'left' ? 'right' : 'left') as NodePath, given);
    if (isKey && around.isSwitchStatement()) {
      for (const one of around.get('cases')) if (one.node.test) this.#made(one.get('test') as NodePath, given);
      return;
    }
    this.isKnown = false;
  }

  #handed(call: NodePath<t.CallExpression>, use: NodePath, isKey: boolean, given: Given): void {
    const callee = call.get('callee') as NodePath;
    const args = call.get('arguments') as NodePath[];
    // `['a', 'b'].includes(e.key)`
    if (isKey && callee.isMemberExpression()) return this.#made(callee.get('object') as NodePath, given);
    const fn = handlerOf(callee);
    if (!fn) return void (this.isKnown = false);
    const inside = new Map(given);
    for (const [i, param] of (fn.get('params') as NodePath[]).entries()) {
      const id = param.isAssignmentPattern() ? (param.get('left') as NodePath) : param;
      const binding = id.isIdentifier() ? fn.scope.getBinding(id.node.name) : undefined;
      const value = args[i];
      if (binding && value && value !== use) inside.set(binding, value);
    }
    const at = args.indexOf(use);
    if (isKey) this.#named((fn.get('params') as NodePath[])[at] ?? use, true, inside);
    else this.enter(fn as NodePath<t.Function>, at, inside);
  }

  /** What a value is made of, down to what is written. */
  #made(value: NodePath, given: Given): void {
    if (this.#seen.has(value.node)) return;
    this.#seen.add(value.node);
    this.values.push(value.toString());
    const names: NodePath<t.Identifier>[] = [];
    if (value.isIdentifier()) names.push(value);
    else value.traverse({ ReferencedIdentifier: (one: NodePath) => void (one.isIdentifier() && names.push(one)) } as never);
    for (const name of names) {
      const binding = name.scope.getBinding(name.node.name);
      // `String`, `undefined`; or a name of the value's own
      if (!binding || binding.path.findParent((one) => one === value)) continue;
      const from = given.get(binding) ?? startOf(binding);
      const handed = from ? [from] : handedTo(binding);
      if (handed) for (const one of handed) this.#made(one, given);
      else this.isKnown = false;
    }
  }
}

/** What a hook of the file is given for a parameter wherever it is called: `'s'` in `useHotkey('s', save)`. Null when that is not all known. */
function handedTo(binding: Binding): NodePath[] | null {
  const fn = binding.scope.path;
  if (!binding.constant || !fn.isFunction()) return null;
  const at = (fn.get('params') as NodePath[]).findIndex((one) => one.node === binding.identifier);
  const id = fn.isFunctionDeclaration() ? fn.node.id : t.isVariableDeclarator(fn.parent) ? fn.parent.id : null;
  const own = t.isIdentifier(id) ? fn.parentPath?.scope.getBinding(id.name) : undefined;
  if (at < 0 || !own?.constant || own.path.find((one) => one.isExportNamedDeclaration() || one.isExportDefaultDeclaration())) return null;
  const given = own.referencePaths.map((use) => (use.parentPath?.isCallExpression() && use.key === 'callee' ? (use.parentPath.get('arguments') as NodePath[])[at] : undefined));
  return given.length > 0 && given.every((one) => one !== undefined) ? given : null;
}

/** What a name stands for: what it is set to once, or the value of a parameter or prop that is left out. */
function startOf(binding: Binding): NodePath | null {
  const { path, identifier } = binding;
  if (!binding.constant) return null;
  if (path.isVariableDeclarator() && path.node.id === identifier) return path.node.init ? (path.get('init') as NodePath) : null;
  if (path.isAssignmentPattern() && path.node.left === identifier) return path.get('right');
  let found: NodePath | null = null;
  path.traverse({
    AssignmentPattern(one) {
      if (one.node.left === identifier) found = one.get('right');
    },
  });
  return found;
}
