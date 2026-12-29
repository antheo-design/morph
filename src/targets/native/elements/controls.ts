import type { Scope } from '@babel/traverse';
import * as t from '@babel/types';
import { attributeName, attributeOf, bare, hasSpread, textOfAttribute, valueOfAttribute, type FileView, type SourceElement } from './file.js';
import type { Host } from './hosts.js';
import { handlerFacts } from './handlers.js';

/** `<input>` by its type. Each is a different control on a phone, as it is in a browser. */

const field = (piece: string, name: string): Host => ({ name, from: `helper:${piece}`, web: true, isText: false });

const BY_TYPE: ReadonlyMap<string, Host> = new Map([
  ['checkbox', field('form-choice', 'Checkbox')],
  ['radio', field('form-choice', 'Radio')],
  ['range', field('form-range', 'Range')],
  ['file', field('form-file', 'FileField')],
  ['hidden', field('form-hidden', 'Hidden')],
  ...['date', 'time', 'datetime-local', 'month', 'week'].map((type): [string, Host] => [type, field('form-date', 'DateField')]),
  ...['submit', 'reset', 'button', 'image'].map((type): [string, Host] => [type, field('form-form', 'Button')]),
]);

const TEXT_INPUT: Host = { name: 'TextInput', from: 'react-native', web: false, isText: false };

export function inputHost(view: FileView, element: SourceElement): Host {
  if (isPlainField(view, element)) return TEXT_INPUT;
  if (element.tag === 'textarea') return field('form-text', 'TextField');
  return BY_TYPE.get(textOfAttribute(element.node, 'type') ?? 'text') ?? field('form-text', 'TextField');
}

/** The words on an `<input type="submit">` without a value. */
export const INPUT_BUTTONS: ReadonlyMap<string, string> = new Map([['submit', 'Submit'], ['reset', 'Reset'], ['button', ''], ['image', 'Submit']]);

/** What a plain TextInput takes the place of: a field whose attributes all have a prop of their own there. */
const SIMPLE = new Set(['type', 'value', 'onChange', 'placeholder', 'className', 'class', 'style', 'key', 'aria-label', 'autoFocus', 'maxLength', 'rows', 'title', 'spellCheck', 'tabIndex']);

/** What each type asks of the keyboard. */
const KEYBOARDS: Readonly<Record<string, readonly [string, t.Expression | true][]>> = {
  text: [],
  search: [['inputMode', t.stringLiteral('search')], ['enterKeyHint', t.stringLiteral('search')]],
  tel: [['inputMode', t.stringLiteral('tel')]],
  email: [['inputMode', t.stringLiteral('email')], ['autoCapitalize', t.stringLiteral('none')], ['autoCorrect', t.booleanLiteral(false)]],
  url: [['inputMode', t.stringLiteral('url')], ['autoCapitalize', t.stringLiteral('none')], ['autoCorrect', t.booleanLiteral(false)]],
  password: [['secureTextEntry', true]],
};

/**
 * Whether a field only shows a value and hands on what is typed: then it needs nothing more than React Native's own
 * TextInput. Anything else (a form, a label, keys, a ref) the TextField helper does as the browser does.
 */
export function isPlainField(view: FileView, element: SourceElement): boolean {
  const { node, scope } = element;
  if (hasSpread(node) || needsMore(view, element)) return false;
  if (!node.openingElement.attributes.every((a) => t.isJSXAttribute(a) && SIMPLE.has(attributeName(a)))) return false;
  const type = attributeOf(node, 'type') ? textOfAttribute(node, 'type') : 'text';
  const change = attributeOf(node, 'onChange');
  const value = attributeOf(node, 'value');
  if (type === null || !(type in KEYBOARDS) || !change || !value) return false;
  if (view.ctx.oracle.numberKind(view.ctx.file, valueOfAttribute(value).loc) !== 'never') return false;
  const handler = valueOfAttribute(change);
  return handlerFacts(view, handler, scope).plain || readsOnlyValue(handler);
}

/** The props of a TextInput for such a field: `onChange={(e) => setName(e.target.value)}` is `onChangeText={setName}`. */
export function plainFieldProps(element: SourceElement): Map<string, t.Expression | true> {
  const { node, scope, tag } = element;
  const props = new Map<string, t.Expression | true>(KEYBOARDS[textOfAttribute(node, 'type') ?? 'text']);
  if (tag === 'textarea') props.set('multiline', true).set('textAlignVertical', t.stringLiteral('top'));
  for (const name of ['value', 'placeholder', 'aria-label', 'autoFocus', 'maxLength', 'rows', 'title', 'spellCheck']) {
    const attribute = attributeOf(node, name);
    if (attribute) props.set(name === 'title' ? 'accessibilityHint' : name, valueOfAttribute(attribute));
  }
  const change = attributeOf(node, 'onChange');
  if (change) props.set('onChangeText', withText(valueOfAttribute(change), scope));
  return props;
}

/** A field in a form, a label or a fieldset is part of it, and one in an element that listens for keys sends it its own. */
function needsMore(view: FileView, element: SourceElement): boolean {
  for (let around = view.parentOf(element); around; around = view.parentOf(around)) {
    if (around.tag === null) continue;
    if (['form', 'label', 'fieldset'].includes(around.tag) || ['onKeyDown', 'onKeyUp', 'onPaste'].some((name) => attributeOf(around.node, name))) return true;
  }
  return false;
}

/** `e.target.value`, for the event a handler takes. */
function isTyped(node: t.Node, event: string): boolean {
  if (!t.isMemberExpression(node) || node.computed || !t.isIdentifier(node.property, { name: 'value' })) return false;
  const { object } = node;
  return t.isMemberExpression(object) && t.isIdentifier(object.object, { name: event }) && t.isIdentifier(object.property) && /^(?:currentT|t)arget$/.test(object.property.name);
}

/** Whether a change handler reads the value from its event and nothing else, before it returns. */
function readsOnlyValue(handler: t.Expression): boolean {
  const fn = bare(handler);
  if (!t.isArrowFunctionExpression(fn)) return false;
  const [event] = fn.params;
  if (fn.params.length !== 1 || !t.isIdentifier(event)) return false;
  let others = false;
  const visit = (node: t.Node): void => {
    if (isTyped(node, event.name)) return;
    // a function inside may run after the event is over
    if (t.isIdentifier(node, { name: event.name }) || t.isFunction(node)) others = true;
    eachChild(node, visit);
  };
  visit(fn.body);
  return !others;
}

/** Such a handler, given the text in the place of the event. */
function withText(handler: t.Expression, scope: Scope): t.Expression {
  const fn = bare(handler);
  if (!t.isArrowFunctionExpression(fn) || !fn.params.length) return handler;
  const [event] = fn.params;
  if (!t.isIdentifier(event)) return handler;
  const { body } = fn;
  // `(e) => setName(e.target.value)` does what `setName` does
  if (t.isCallExpression(body) && t.isIdentifier(body.callee) && body.arguments.length === 1 && body.arguments[0] && isTyped(body.arguments[0], event.name)) return body.callee;
  const name = ['text', 'typed', 'nextText'].find((n) => !scope.hasBinding(n) && !mentions(fn, n)) ?? 'typedText';
  const visit = (node: t.Node): void => {
    for (const key of t.VISITOR_KEYS[node.type] ?? []) {
      const child: unknown = Reflect.get(node, key);
      if (Array.isArray(child)) for (const [i, c] of (child as unknown[]).entries()) if (t.isNode(c)) isTyped(c, event.name) ? (child[i] = t.identifier(name)) : visit(c);
      if (t.isNode(child)) isTyped(child, event.name) ? Reflect.set(node, key, t.identifier(name)) : visit(child);
    }
  };
  visit(fn);
  fn.params = [t.identifier(name)];
  return fn;
}

function eachChild(node: t.Node, visit: (child: t.Node) => void): void {
  for (const key of t.VISITOR_KEYS[node.type] ?? []) {
    const child: unknown = Reflect.get(node, key);
    for (const c of Array.isArray(child) ? child : [child]) if (t.isNode(c)) visit(c);
  }
}

function mentions(root: t.Node, name: string): boolean {
  let found = false;
  t.traverseFast(root, (n) => {
    if (t.isIdentifier(n, { name })) found = true;
  });
  return found;
}
