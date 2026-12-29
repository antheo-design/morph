import generateModule from '@babel/generator';
import * as t from '@babel/types';
import { LATEST, MARKUP, WRITE } from '../../../src/form/names.js';

/** Thrown for a form the player does not know how to run. It says nothing about the form, and a test must not hide it. */
export class CannotPlay extends Error {}

/** The names code finds, by `with`: getters where a framework reads the value now, plain values where a render took it. */
export type Names = Record<string, unknown>;

const generate = generateModule.default;
const TYPES = new Set(['typeAnnotation', 'returnType', 'typeParameters', 'typeArguments', 'superTypeParameters', 'accessibility', 'readonly', 'declare', 'definite']);
const kept = new WeakMap<t.Node, (names: Names) => unknown>();

/** The code without its types, with the cell of `$write` and `$latest` given by name, as plain JavaScript text. */
function plain(node: t.Node): t.Node {
  if (t.isTSAsExpression(node) || t.isTSSatisfiesExpression(node) || t.isTSNonNullExpression(node) || t.isParenthesizedExpression(node)) return plain(node.expression);
  if (t.isCallExpression(node) && t.isIdentifier(node.callee)) {
    if (node.callee.name === MARKUP) throw new CannotPlay('markup held as a value');
    if (node.callee.name === WRITE || node.callee.name === LATEST) {
      const [cell, ...rest] = node.arguments;
      if (!t.isIdentifier(cell)) throw new CannotPlay('a write to something that is no cell');
      return t.callExpression(node.callee, [t.stringLiteral(cell.name), ...rest.map((a) => plain(a) as t.Expression)]);
    }
  }
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(node)) {
    if (TYPES.has(key) || key === 'loc' || key.endsWith('Comments') || (key === 'optional' && t.isPattern(node)) || (key === 'optional' && t.isIdentifier(node))) continue;
    if (Array.isArray(value)) out[key] = value.map((v: unknown) => (isNode(v) ? plain(v) : v));
    else out[key] = isNode(value) ? plain(value) : value;
  }
  return out as unknown as t.Node;
}

function isNode(v: unknown): v is t.Node {
  return typeof v === 'object' && v !== null && typeof (v as { type?: unknown }).type === 'string';
}

function compiled(node: t.Node, wrap: (code: string) => string): (names: Names) => unknown {
  const known = kept.get(node);
  if (known) return known;
  const code = wrap(generate(plain(node), { comments: false }).code);
  // `with` is what lets a framework's live reads be getters; only code in sloppy mode may use it
  const run = new Function('$names', `with ($names) { ${code} }`) as (names: Names) => unknown;
  kept.set(node, run);
  return run;
}

/** The value of an expression where these names are in scope. */
export function valueOf(node: t.Expression, names: Names): unknown {
  return compiled(node, (code) => `return (${code});`)(names);
}

/** Runs a function body and gives what it returns. */
export function runBody(body: t.BlockStatement, names: Names): unknown {
  return compiled(body, (code) => `return (() => ${code})();`)(names);
}

/** Runs top level statements and gives the names they declare. */
export function runStatements(statements: readonly t.Statement[], names: Names): Names {
  const declared = statements.flatMap((s) => {
    const d = (t.isExportNamedDeclaration(s) && s.declaration) || s;
    return t.isDeclaration(d) ? Object.keys(t.getOuterBindingIdentifiers(d)) : [];
  });
  const bare = statements.map((s) => (t.isExportNamedDeclaration(s) && s.declaration ? s.declaration : s));
  const body = t.blockStatement([...bare, t.returnStatement(t.objectExpression(declared.map((n) => t.objectProperty(t.identifier(n), t.identifier(n), false, true))))]);
  return runBody(body, names) as Names;
}

const patterns = new WeakMap<t.Node, (names: Names) => unknown>();

/** What a pattern takes out of a value, by name. */
export function takenBy(pattern: t.Node, value: unknown, names: Names): Names {
  if (t.isIdentifier(pattern)) return { [pattern.name]: value };
  let run = patterns.get(pattern);
  if (!run) {
    const all = Object.keys(t.getBindingIdentifiers(pattern));
    run = new Function('$names', `with ($names) { return (${generate(plain(pattern), { comments: false }).code}) => ({ ${all.join(', ')} }); }`) as (names: Names) => unknown;
    patterns.set(pattern, run);
  }
  return (run(names) as (v: unknown) => Names)(value);
}

/** A scope inside another one. */
export function inside(names: Names, own: Names = {}): Names {
  const made = Object.create(names) as Names;
  // defined, not assigned: an outer name that is read anew each time would take the assignment for itself
  for (const [name, value] of Object.entries(own)) Object.defineProperty(made, name, { value, writable: true, enumerable: true, configurable: true });
  return made;
}

/** Adds a name that is read anew each time. */
export function live(names: Names, name: string, get: () => unknown): void {
  Object.defineProperty(names, name, { get, set: () => { throw new CannotPlay(`\`${name}\` is assigned`); }, enumerable: true, configurable: true });
}
