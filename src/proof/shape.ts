import * as t from '@babel/types';
import { asMarkup } from '../form/names.js';
import { codeKey } from '../form/same.js';
import { bare } from './forms.js';

const LEFT_OUT = new Set(['typeAnnotation', 'typeParameters', 'typeArguments', 'returnType', 'optional', 'declare', 'definite', 'accessibility', 'predicate', 'superTypeParameters', 'implements', 'decorators', 'importKind', 'exportKind']);

/** The names one function, block, loop or catch declares for the code inside it. */
interface Names {
  own: Map<string, string>;
  outer: Names | null;
}

/**
 * Code as text with everything taken away that does nothing: types, brackets, comments, the names of its own variables.
 * Two pieces with the same text are the same code. `rename` gives the common name of a name from outside; a name the
 * code declares becomes a number, in the scope it is declared in, so a parameter never passes for something outside.
 */
export function shapeOf(node: t.Node, rename: (name: string) => string = (n) => n): string {
  let count = 0;

  const enter = (declared: t.Node[], outer: Names | null): Names => {
    const own = new Map<string, string>();
    for (const d of declared) {
      for (const name of Object.keys(t.getBindingIdentifiers(d, false, true))) if (!own.has(name)) own.set(name, `$${count++}`);
    }
    return { own, outer };
  };
  const find = (name: string, names: Names | null): string => {
    for (let at = names; at; at = at.outer) {
      const id = at.own.get(name);
      if (id) return id;
    }
    return `'${rename(name)}`;
  };

  /** The scope the code inside `n` runs in. */
  const inside = (n: t.Node, names: Names | null): Names | null => {
    if (t.isFunction(n)) return enter([...n.params, ...(t.isFunctionExpression(n) && n.id ? [n.id] : [])], names);
    if (t.isBlockStatement(n)) return enter(n.body.filter((s) => t.isDeclaration(s)), names);
    if (t.isSwitchStatement(n)) return enter(n.cases.flatMap((c) => c.consequent.filter((s) => t.isDeclaration(s))), names);
    if (t.isForStatement(n) && t.isVariableDeclaration(n.init)) return enter([n.init], names);
    if ((t.isForOfStatement(n) || t.isForInStatement(n)) && t.isVariableDeclaration(n.left)) return enter([n.left], names);
    if (t.isCatchClause(n) && n.param) return enter([n.param], names);
    return names;
  };

  const write = (raw: t.Node | null | undefined, outer: Names | null): string => {
    if (!raw) return '_';
    const n = bare(raw);
    const names = inside(n, outer);
    const go = (x: t.Node | null | undefined): string => write(x, names);
    const body = (x: t.Statement): string => go(t.isBlockStatement(x) ? x : t.blockStatement([x]));
    if (t.isIdentifier(n)) return find(n.name, names);
    const markup = asMarkup(n);
    if (markup) return `markup(${markup.map((m) => codeKey(m)).join()})`;
    if (t.isTemplateElement(n)) return JSON.stringify(n.value.cooked ?? n.value.raw);
    if (t.isArrowFunctionExpression(n)) {
      // `() => { return x }` is `() => x`
      const only = t.isBlockStatement(n.body) && n.body.body.length === 1 ? n.body.body[0] : null;
      const result = t.isReturnStatement(only) && only.argument ? only.argument : n.body;
      return `fn${n.async ? '*' : ''}(${n.params.map(go).join()})=>${go(result)}`;
    }
    if (t.isObjectProperty(n) && !n.computed) return `${keyName(n.key, go)}:${go(n.value)}`;
    if (t.isObjectMethod(n) && !n.computed) return `${n.kind}${n.async ? '*' : ''}${n.generator ? '**' : ''} ${keyName(n.key, go)}(${n.params.map(go).join()})${go(n.body)}`;
    if ((t.isMemberExpression(n) || t.isOptionalMemberExpression(n)) && !n.computed) {
      return `${go(n.object)}${n.optional ? '?.' : '.'}${t.isIdentifier(n.property) ? n.property.name : go(n.property)}`;
    }
    if (t.isBlockStatement(n)) return `{${n.body.filter((s) => !t.isTypeScript(s) && !t.isEmptyStatement(s)).map(go).join(';')}}`;
    if (t.isIfStatement(n)) return `if(${go(n.test)})${body(n.consequent)}else${n.alternate ? body(n.alternate) : '_'}`;
    if (t.isLabeledStatement(n)) return `label ${n.label.name}:${go(n.body)}`;
    if (t.isBreakStatement(n) || t.isContinueStatement(n)) return `${n.type} ${n.label?.name ?? ''}`;
    const parts: string[] = [];
    for (const key of Object.keys(t.NODE_FIELDS[n.type] ?? {})) {
      // `?.` before a call is a field of the call; on anything else `optional` is a type
      if (LEFT_OUT.has(key) && !(key === 'optional' && t.isOptionalCallExpression(n))) continue;
      const v = (n as unknown as Record<string, unknown>)[key];
      if (v === undefined || v === null || v === false) continue;
      if (Array.isArray(v)) parts.push(`${key}[${v.map((x) => go(x as t.Node | null)).join()}]`);
      else if (typeof v === 'object' && 'type' in v) parts.push(`${key}(${go(v as t.Node)})`);
      else parts.push(`${key}=${JSON.stringify(typeof v === 'bigint' ? String(v) : v)}`);
    }
    return `${n.type}{${parts.join()}}`;
  };
  return write(node, null);
}

function keyName(key: t.Node, go: (x: t.Node) => string): string {
  if (t.isIdentifier(key)) return JSON.stringify(key.name);
  return t.isStringLiteral(key) ? JSON.stringify(key.value) : go(key);
}
