import * as t from '@babel/types';
import type { ModuleIR } from './model.js';
import type { TypeOracle } from './oracle.js';

/**
 * React types many parameters from their context: `onClick={(event) => …}` gets `MouseEvent<HTMLButtonElement>`, a
 * callback passed to a typed prop gets that prop's parameters. Moved into a script function they lose that context, so
 * every unannotated parameter still at its place in the source gets the type TypeScript gave it there.
 */
export function annotateParams(mod: ModuleIR, file: string, oracle: TypeOracle): void {
  for (const fn of [...mod.components, ...mod.hooks]) {
    annotateIn(fn.items, file, oracle);
    if ('template' in fn) annotateIn(fn.template, file, oracle);
    // markup kept out of the template (KeptMarkup `expression`): a target that writes it reads its parameters typed too
    annotateIn((fn.keptMarkup ?? []).flatMap((k) => (k.kind === 'expression' ? [k.expr] : [])), file, oracle);
    if ('returns' in fn) annotateIn(fn.returns, file, oracle);
  }
}

/** The same for the functions inside one value (an expression, a node list, IR holding nodes). */
export function annotateIn(root: unknown, file: string, oracle: TypeOracle, seen: Set<object> = new Set()): void {
  const visit = (value: unknown): void => {
    if (!value || typeof value !== 'object' || seen.has(value)) return;
    seen.add(value);
    if (Array.isArray(value)) {
      for (const v of value) visit(v);
      return;
    }
    const node = value as { type?: unknown };
    if (typeof node.type === 'string' && (t.isFunction(node as t.Node) || t.isObjectMethod(node as t.Node))) {
      const params = (node as t.Function).params;
      const given: t.Identifier[] = [];
      for (const p of params) {
        if (!t.isIdentifier(p) || p.typeAnnotation || (p.start == null && !p.loc)) continue;
        // a copied node (a row of a list kept in a local) has its location but no offset
        const type = p.start != null ? oracle.typeAt(file, p.start) : p.loc ? oracle.typeAtLocation(file, p.loc.start.line, p.loc.start.column) : null;
        if (!type) continue;
        p.typeAnnotation = t.tsTypeAnnotation(type);
        given.push(p);
      }
      // `(next) => …` where `(next?: boolean) => void` is asked for: it may be called without, so the last ones that
      // take undefined are optional
      for (const p of [...params].reverse()) {
        const type = t.isIdentifier(p) && given.includes(p) && t.isTSTypeAnnotation(p.typeAnnotation) ? p.typeAnnotation.typeAnnotation : null;
        if (!t.isIdentifier(p) || !t.isTSUnionType(type) || !type.types.some((x) => t.isTSUndefinedKeyword(x))) break;
        const rest = type.types.filter((x) => !t.isTSUndefinedKeyword(x));
        p.optional = true;
        p.typeAnnotation = t.tsTypeAnnotation(rest.length === 1 ? rest[0]! : t.tsUnionType(rest));
      }
    }
    for (const [key, v] of Object.entries(value)) {
      if (key === 'loc' || key === 'leadingComments' || key === 'trailingComments' || key === 'innerComments' || key === 'extra') continue;
      visit(v);
    }
  };
  visit(root);
}

/** React's event fields that are never null in its types, though the DOM's may be, by the event type that has them. */
const NON_NULL_FIELDS: Record<string, string[]> = {
  DragEvent: ['dataTransfer', 'target'],
  ClipboardEvent: ['clipboardData', 'target'],
  MouseEvent: ['target'], PointerEvent: ['target'], KeyboardEvent: ['target'], FocusEvent: ['target'], TouchEvent: ['target'],
  WheelEvent: ['target'], AnimationEvent: ['target'], TransitionEvent: ['target'], CompositionEvent: ['target'], UIEvent: ['target'],
  SyntheticEvent: ['target'], BaseSyntheticEvent: ['target'],
};

/**
 * A handler typed with React's event (`(e: React.DragEvent<HTMLDivElement>) => …`) reads `e.dataTransfer` and
 * `e.target` as React typed them, never null; the DOM event a target hands over types them `… | null`. Each such read
 * states React's type with `!` (only these fields, only on a parameter React typed as its event).
 */
export function assertReactEventFields(mod: ModuleIR): void {
  const reactTypes = new Map<string, string>();
  for (const d of mod.imports) {
    if (d.source.value !== 'react') continue;
    for (const s of d.specifiers) {
      if (t.isImportSpecifier(s)) reactTypes.set(s.local.name, t.isIdentifier(s.imported) ? s.imported.name : s.imported.value);
      else reactTypes.set(`${s.local.name}.`, '');
    }
  }
  const eventOf = (type: t.Node | null | undefined): string | null => {
    if (!t.isTSTypeAnnotation(type) || !t.isTSTypeReference(type.typeAnnotation)) return null;
    const name = type.typeAnnotation.typeName;
    if (t.isTSQualifiedName(name) && t.isIdentifier(name.left) && (name.left.name === 'React' || reactTypes.has(`${name.left.name}.`))) return name.right.name;
    return t.isIdentifier(name) ? (reactTypes.get(name.name) ?? null) : null;
  };
  const fix = (fn: t.Function): void => {
    const fields = new Map<string, string[]>();
    for (const p of fn.params) {
      const event = t.isIdentifier(p) ? eventOf(p.typeAnnotation) : null;
      const list = event ? NON_NULL_FIELDS[event] : undefined;
      if (t.isIdentifier(p) && list) fields.set(p.name, list);
    }
    if (!fields.size) return;
    const visit = (n: t.Node): void => {
      for (const k of t.VISITOR_KEYS[n.type] ?? []) {
        const v: unknown = Reflect.get(n, k);
        if (Array.isArray(v)) {
          v.forEach((c: unknown, i) => {
            if (!t.isNode(c)) return;
            visit(c);
            v[i] = wrap(c, n, k);
          });
        } else if (t.isNode(v)) {
          visit(v);
          Reflect.set(n, k, wrap(v, n, k));
        }
      }
    };
    const wrap = (c: t.Node, parent: t.Node, key: string): t.Node => {
      if (!t.isMemberExpression(c) || c.computed || !t.isIdentifier(c.object) || !t.isIdentifier(c.property)) return c;
      if (!fields.get(c.object.name)?.includes(c.property.name)) return c;
      // a write, an existing `!`, or a test (`if (e.target)`) needs no statement
      // the author's own cast (`e.target as Element`) already says what it is
      if (t.isTSAsExpression(parent) || t.isTSSatisfiesExpression(parent) || t.isTSTypeAssertion(parent) || t.isTSNonNullExpression(parent) || (t.isAssignmentExpression(parent) && key === 'left') || ((t.isIfStatement(parent) || t.isConditionalExpression(parent)) && key === 'test') || t.isLogicalExpression(parent) || t.isUnaryExpression(parent, { operator: '!' }) || (t.isOptionalMemberExpression(parent) && key === 'object') || (t.isBinaryExpression(parent) && /^[!=]==?$/.test(parent.operator))) return c;
      return t.tsNonNullExpression(c);
    };
    visit(fn.body);
  };
  const seen = new Set<object>();
  const walk = (value: unknown): void => {
    if (!value || typeof value !== 'object' || seen.has(value)) return;
    seen.add(value);
    if (Array.isArray(value)) {
      for (const v of value) walk(v);
      return;
    }
    if (t.isNode(value) && t.isFunction(value)) fix(value);
    for (const [k, v] of Object.entries(value)) {
      if (k === 'loc' || k === 'leadingComments' || k === 'trailingComments' || k === 'innerComments' || k === 'extra') continue;
      walk(v);
    }
  };
  for (const fn of [...mod.components, ...mod.hooks]) {
    walk(fn.items);
    if ('template' in fn) walk(fn.template);
    walk((fn.keptMarkup ?? []).flatMap((k) => (k.kind === 'expression' ? [k.expr] : [])));
  }
}
