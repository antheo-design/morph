import * as t from '@babel/types';
import type { AttrNode, ComponentIR, ElementNode, ModuleIR } from '../../ir/model.js';
import { domAttributeName, domEventName } from '../../ir/dom.js';
import { MOTION_PROPS, MOTION_UNCONVERTED } from './motion.js';

/**
 * A tag held in a variable whose values are a known set of elements. An Angular template names every tag it writes, so
 * the element is an `@switch` over the value with one branch per tag; each branch writes the same attributes, and the
 * children once, in an `<ng-template>` every branch renders. Exact for these sources:
 * - a prop typed as a union of tag names (`as?: 'h1' | 'p'`, or a type alias of the file naming one), with a default
 *   or required: the value is always one of them;
 * - a lookup in a constant object of the file (`const els = { p: motion.p, span: 'span' }`, `els[as]`) whose values
 *   are intrinsic or motion elements, which React's checker accepted (an index outside its keys types the lookup as
 *   `any` in strict mode, and the lookup is then not converted): each key is a branch rendering its value's element;
 * - a choice between names (`href ? 'a' : 'button'`), a name with such a prop before it (`as || 'div'`), and a heading of
 *   a level (`h${level}`).
 */
export interface TagChoice {
  /** the value the branches test (the prop, the lookup's key) */
  subject: t.Expression;
  cases: { value: string; tag: string; motion: boolean }[];
}

// a tag name, of an element whose React props mean the same on the DOM element (a field's onChange does not)
const TAG = /^[a-z][a-z0-9]*$/;
const FIELDS = new Set(['input', 'textarea', 'select']);

/** The literal strings a type is a union of, through the file's own type aliases; null when it is anything else. */
function literalTags(type: t.TSType | null | undefined, mod: ModuleIR, seen = new Set<string>()): string[] | null {
  if (!type) return null;
  if (t.isTSParenthesizedType(type)) return literalTags(type.typeAnnotation, mod, seen);
  if (t.isTSLiteralType(type)) return t.isStringLiteral(type.literal) ? [type.literal.value] : null;
  if (t.isTSUnionType(type)) {
    const all: string[] = [];
    for (const member of type.types) {
      // an optional prop's `undefined` takes its default (required below)
      if (t.isTSUndefinedKeyword(member)) continue;
      const tags = literalTags(member, mod, seen);
      if (!tags) return null;
      all.push(...tags);
    }
    return all;
  }
  if (t.isTSTypeReference(type) && t.isIdentifier(type.typeName) && !type.typeParameters) {
    const name = type.typeName.name;
    if (seen.has(name)) return null;
    seen.add(name);
    for (const s of mod.moduleBody) {
      const d = t.isExportNamedDeclaration(s) ? s.declaration : s;
      if (t.isTSTypeAliasDeclaration(d) && d.id.name === name && !d.typeParameters) return literalTags(d.typeAnnotation, mod, seen);
    }
  }
  return null;
}

function bare(e: t.Expression): t.Expression {
  return t.isTSAsExpression(e) || t.isTSSatisfiesExpression(e) || t.isTSNonNullExpression(e) || t.isParenthesizedExpression(e) ? bare(e.expression) : e;
}

/** The constant object a file declares under `name` (`const els = { … } as const`), or null. */
function constTable(mod: ModuleIR, name: string): t.ObjectExpression | null {
  for (const s of mod.moduleBody) {
    const d = t.isExportNamedDeclaration(s) ? s.declaration : s;
    if (!t.isVariableDeclaration(d) || d.kind !== 'const') continue;
    for (const v of d.declarations) {
      const init = v.init ? bare(v.init) : null;
      if (t.isIdentifier(v.id, { name }) && init && t.isObjectExpression(init)) return init;
    }
  }
  return null;
}

/** The element a table value renders: `motion.p` (a motion element), `'span'`; null for anything else. */
function tableElement(value: t.Node, mod: ModuleIR): { tag: string; motion: boolean } | null {
  if (t.isStringLiteral(value)) return TAG.test(value.value) && !FIELDS.has(value.value) ? { tag: value.value, motion: false } : null;
  if (t.isMemberExpression(value) && !value.computed && t.isIdentifier(value.object) && mod.motionNames.has(value.object.name) && t.isIdentifier(value.property)) {
    const tag = value.property.name;
    return TAG.test(tag) && !FIELDS.has(tag) ? { tag, motion: true } : null;
  }
  return null;
}

const HEADINGS = ['h1', 'h2', 'h3', 'h4', 'h5', 'h6'];

/** Every tag a value may name; null when it may be anything else. */
function namesOf(value: t.Expression, comp: ComponentIR, mod: ModuleIR): string[] | null {
  const at = bare(value);
  if (t.isStringLiteral(at)) return [at.value];
  const both = (one: t.Expression, other: t.Expression): string[] | null => {
    const [a, b] = [namesOf(one, comp, mod), namesOf(other, comp, mod)];
    return a && b && [...a, ...b];
  };
  if (t.isConditionalExpression(at)) return both(at.consequent, at.alternate);
  if (t.isLogicalExpression(at) && at.operator !== '&&') return both(at.left, at.right);
  // a heading has a level from 1 to 6: there are no other elements of such a name
  if (t.isTemplateLiteral(at) && at.expressions.length === 1 && at.quasis[0]?.value.raw === 'h' && !at.quasis[1]?.value.raw) return HEADINGS;
  const prop = t.isIdentifier(at) ? comp.props.find((p) => p.local === at.name) : undefined;
  return prop ? literalTags(comp.declared.get(prop.key)?.type ?? prop.type, mod) : null;
}

/** `typed`: whether React's checker gave a source expression a type (not `any`: a string type, or components). */
export function tagChoice(comp: ComponentIR, mod: ModuleIR, name: string, typed: (e: t.Expression) => boolean): TagChoice | null {
  // a prop typed as a union of tag names
  const prop = comp.props.find((p) => p.local === name && p.kind !== 'children');
  if (prop) {
    const declared = comp.declared.get(prop.key);
    if (!prop.defaultValue && (!declared || declared.optional)) return null;
    const tags = literalTags(declared?.type ?? prop.type, mod);
    if (!tags?.length || tags.some((x) => !TAG.test(x) || FIELDS.has(x))) return null;
    const fallback = prop.defaultValue ? bare(prop.defaultValue) : null;
    if (fallback && !(t.isStringLiteral(fallback) && tags.includes(fallback.value))) return null;
    return { subject: t.identifier(name), cases: [...new Set(tags)].map((x) => ({ value: x, tag: x, motion: false })) };
  }
  // `const Tag = table[key]`
  for (const item of comp.items) {
    if (item.kind !== 'derived' || !t.isIdentifier(item.id, { name }) || !item.init) continue;
    const lookup = bare(item.init);
    const names = namesOf(lookup, comp, mod);
    if (names && !names.some((x) => !TAG.test(x) || FIELDS.has(x))) return { subject: Object.assign(t.identifier(name), { loc: null }), cases: [...new Set(names)].map((x) => ({ value: x, tag: x, motion: false })) };
    if (!t.isMemberExpression(lookup) || !lookup.computed || !t.isIdentifier(lookup.object) || !t.isExpression(lookup.property)) return null;
    const table = constTable(mod, lookup.object.name);
    if (!table || !table.properties.length || !typed(lookup)) return null;
    const cases: TagChoice['cases'] = [];
    for (const p of table.properties) {
      if (!t.isObjectProperty(p) || p.computed) return null;
      const key = t.isIdentifier(p.key) ? p.key.name : t.isStringLiteral(p.key) ? p.key.value : null;
      const element = key === null ? null : tableElement(p.value, mod);
      if (key === null || !element) return null;
      cases.push({ value: key, ...element });
    }
    return { subject: lookup.property, cases };
  }
  return null;
}

/**
 * A table of motion elements (`const els = { p: motion.p }`) read only as `els[key]` into a value the markup renders
 * as its tag: the template's `@switch` writes each element itself, so on Angular the table holds each one's tag name
 * (`{ p: 'p' }`), which keeps its keys for the types that name them (`keyof typeof els`) and reads no `motion` export.
 */
export function motionTablesAsTags(mod: ModuleIR): t.Statement[] {
  const lookups = new Map<string, number>();
  const reads = new Map<string, number>();
  for (const comp of mod.components) {
    const tagged = new Map<string, string>();
    for (const item of comp.items) {
      if (item.kind === 'derived' && t.isIdentifier(item.id) && item.init) {
        const lookup = bare(item.init);
        if (t.isMemberExpression(lookup) && lookup.computed && t.isIdentifier(lookup.object)) {
          lookups.set(lookup.object.name, (lookups.get(lookup.object.name) ?? 0) + 1);
          tagged.set(item.id.name, lookup.object.name);
        }
      }
    }
    for (const item of comp.items)
      for (const v of Object.values(item))
        if (t.isNode(v))
          t.traverseFast(v, (x) => {
            if (t.isIdentifier(x)) reads.set(x.name, (reads.get(x.name) ?? 0) + 1);
          });
    // a value taken from a table that a script item reads again (beyond its own declaration) is not only a tag
    for (const [name, table] of tagged) if ((reads.get(name) ?? 0) > 1) lookups.delete(table);
  }
  return mod.moduleBody.map((s) => {
    const d = t.isExportNamedDeclaration(s) ? s.declaration : s;
    if (!t.isVariableDeclaration(d) || d.kind !== 'const' || d.declarations.length !== 1) return s;
    const v = d.declarations[0];
    const init = v?.init ? bare(v.init) : null;
    if (!v || !t.isIdentifier(v.id) || !init || !t.isObjectExpression(init)) return s;
    const name = v.id.name;
    // every read of the table is one lookup of a component's (the declaration's own name counts once)
    if (!lookups.has(name) || (reads.get(name) ?? 0) !== lookups.get(name)) return s;
    const elements = init.properties.map((p) => (t.isObjectProperty(p) && !p.computed ? tableElement(p.value, mod) : null));
    if (!elements.length || elements.some((e) => !e) || !elements.some((e) => e?.motion)) return s;
    return transformTable(s, mod);
  });
}

/** The statement with each `motion.x` value of its object written as the tag name `'x'`. */
function transformTable(s: t.Statement, mod: ModuleIR): t.Statement {
  const copy = t.cloneNode(s, true, false);
  t.traverseFast(copy, (n) => {
    if (!t.isObjectProperty(n) || n.computed) return;
    const element = tableElement(n.value, mod);
    if (element?.motion) n.value = t.stringLiteral(element.tag);
  });
  return copy;
}

/**
 * The element one branch writes: the variable's element with this tag, its props as that element takes them (React's
 * DOM names, DOM events, Framer's props on a motion element); a reason when a prop has no element counterpart.
 */
export function asTagElement(n: ElementNode, c: TagChoice['cases'][number]): ElementNode | string {
  const attrs: AttrNode[] = [];
  const motion: Record<string, t.Expression> | null = c.motion ? {} : null;
  for (const a of n.attrs) {
    const name = 'name' in a ? (a.kind === 'event' ? a.react : a.name) : null;
    if (motion && name && (MOTION_PROPS.has(name) || MOTION_UNCONVERTED.has(name))) {
      motion[name] = a.kind === 'expr' ? a.expr : a.kind === 'event' ? a.handler : a.kind === 'static' ? t.stringLiteral(a.value) : t.booleanLiteral(true);
      continue;
    }
    if (a.kind === 'slotProp') return `markup passed to its "${a.name}" prop, which an element does not take`;
    if (a.kind === 'event') attrs.push({ ...a, name: domEventName(a.react, c.tag, []) });
    else if (a.kind === 'static' || a.kind === 'expr' || a.kind === 'bool') attrs.push({ ...a, name: a.name === 'class' ? 'class' : domAttributeName(a.name) });
    else attrs.push(a);
  }
  return { ...n, tag: c.tag, component: false, motion, attrs };
}
