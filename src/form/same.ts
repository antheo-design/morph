import * as t from '@babel/types';
import { asMarkup } from './names.js';
import { copy, rewriteNames, type Piece } from './rename.js';
import { declaringScope, unwrap, type Scope } from './scope.js';
import type { FormNode } from './types.js';

/**
 * Whether two pieces of code are the same code. Left out, because they change nothing a program does: places, comments,
 * parentheses, which quotes a string has, whether a plain key is quoted, types. Everything else counts, down to the order of
 * operands: rules that make different code equal belong to the proof, where each has a name and a reason.
 */
export interface SameOptions {
  /** `true`: names a piece declares inside itself (parameters, inner constants) may differ, as long as each is used alike */
  anyLocals?: boolean;
}

export function sameCode(a: Piece | null | undefined, b: Piece | null | undefined, options: SameOptions = {}): boolean {
  if (!a || !b) return !a && !b;
  return codeKey(a, options) === codeKey(b, options);
}

/** A text that is equal exactly when the code is (as sameCode sees it), to look code up by. */
export function codeKey(piece: Piece, options: SameOptions = {}): string {
  const p = options.anyLocals ? numberLocals(copy(piece)) : piece;
  return 'kind' in p && !('type' in p) ? nodeKey(p) : key(p as t.Node);
}

/** Names every local by the order it is met in: the same code with other local names becomes the same text. */
function numberLocals<P extends Piece>(piece: P): P {
  const numbers = new Map<Scope, Map<string, string>>();
  let n = 0;
  return rewriteNames(piece, (name, scope) => {
    const s = declaringScope(scope, name);
    if (!s || name === 'arguments') return null;
    const of = numbers.get(s) ?? new Map<string, string>();
    numbers.set(s, of);
    if (!of.has(name)) of.set(name, `#${n++}`);
    return of.get(name)!;
  });
}

const TYPE_FIELDS = new Set(['typeAnnotation', 'typeParameters', 'typeArguments', 'returnType', 'superTypeParameters', 'superTypeArguments', 'implements', 'predicate', 'declare', 'definite', 'accessibility', 'abstract', 'override', 'readonly']);

function key(input: t.Node): string {
  const node = unwrap(input);
  const markup = asMarkup(node);
  if (markup) return `markup(${markup.map(nodeKey).join(',')})`;
  switch (node.type) {
    case 'StringLiteral':
    case 'DirectiveLiteral':
      return JSON.stringify(node.value);
    case 'TemplateLiteral':
      if (node.expressions.length === 0) return JSON.stringify(node.quasis[0]?.value.cooked ?? '');
      return `template(${node.quasis.map((q, i) => JSON.stringify(q.value.cooked) + (node.expressions[i] ? `,${key(node.expressions[i])}` : '')).join(',')})`;
    case 'TaggedTemplateExpression':
      return `tagged(${key(node.tag)},${node.quasi.quasis.map((q, i) => JSON.stringify(q.value.raw) + (node.quasi.expressions[i] ? `,${key(node.quasi.expressions[i])}` : '')).join(',')})`;
    case 'NumericLiteral':
      return String(node.value);
    case 'Identifier':
      return node.name;
    case 'MemberExpression':
    case 'OptionalMemberExpression':
      return `${key(node.object)}${node.optional ? '?.' : node.type === 'OptionalMemberExpression' ? '.~' : '.'}${propertyKey(node.property, node.computed)}`;
    case 'ObjectProperty':
      return `${propertyKey(node.key, node.computed)}:${key(node.value)}`;
    case 'ArrowFunctionExpression':
      return `${node.async ? 'async ' : ''}(${node.params.map(key).join(',')})=>${key(node.body)}`;
    default:
      return generic(node);
  }
}

/** `a.b`, `a['b']` and `{ b }`, `{ 'b' }` name the same property. */
function propertyKey(property: t.Node, computed: boolean): string {
  const p = unwrap(property);
  if (!computed && t.isIdentifier(p)) return JSON.stringify(p.name);
  if (t.isStringLiteral(p)) return JSON.stringify(p.value);
  if (t.isNumericLiteral(p)) return JSON.stringify(String(p.value));
  return computed ? `[${key(p)}]` : key(p);
}

function generic(node: t.Node): string {
  const fields = node as unknown as Record<string, unknown>;
  const isPattern = t.isPattern(node) || t.isRestElement(node);
  const parts: string[] = [];
  for (const name of Object.keys(t.NODE_FIELDS[node.type] ?? {}).sort()) {
    if (TYPE_FIELDS.has(name) || (isPattern && name === 'optional')) continue;
    const text = value(fields[name]);
    if (text !== '') parts.push(`${name}=${text}`);
  }
  return `${node.type}(${parts.join(',')})`;
}

function value(v: unknown): string {
  if (v === null || v === undefined || v === false) return '';
  if (Array.isArray(v)) return v.length ? `[${v.map((x) => value(x) || '_').join(',')}]` : '';
  if (typeof v === 'object') return 'type' in v ? key(v as t.Node) : JSON.stringify(v);
  return JSON.stringify(v);
}

/** The same for a node of a view: every field but its place, in a fixed order. */
function nodeKey(node: FormNode): string {
  return part(node);
}

function part(v: unknown): string {
  if (v === null || v === undefined) return '_';
  if (Array.isArray(v)) return `[${v.map(part).join(',')}]`;
  if (typeof v !== 'object') return JSON.stringify(v);
  if ('type' in v && typeof v.type === 'string' && v.type in t.NODE_FIELDS) return key(v as t.Node);
  const fields = Object.entries(v).filter(([name, x]) => name !== 'at' && x !== undefined && x !== null);
  return `{${fields.sort(([a], [b]) => (a < b ? -1 : 1)).map(([name, x]) => `${name}:${part(x)}`).join(',')}}`;
}
