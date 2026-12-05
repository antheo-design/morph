import * as t from '@babel/types';
import type { AttrNode, ComponentIR, ElementNode, ModuleIR, TNode } from '../../ir/model.js';
import { cloneWithRefs } from '../../ir/rewrite.js';
import { ACTION_PROPS, UNCONVERTED } from './motion.js';

/**
 * A table of Framer Motion elements keyed by their own tags (`const motionElements = { div: motion.div, span: motion.span
 * }`, Magic UI's `as` prop), read with a tag the component is given (`const MotionComponent = motionElements[Component]`)
 * and rendered (`<MotionComponent initial="hidden" …>`), is a motion element whose tag is that tag: React renders
 * `motion[Component]`. Svelte writes it as such, `<svelte:element this={Component} use:motionAction={…}>`, with the
 * Framer props moved to the element's motion props as lowering moves them on `<motion.div>`. Everything else stays as it
 * was and keeps the motion-value error: a table with any other entry, a read with anything but a name the component
 * holds, the element or the table read anywhere else.
 */

/** The elements rewritten here: their tag is always a tag name (a key of the table), whatever the type checker knows. */
const tagElements = new WeakSet<ElementNode>();

/** The element's tag is a name it holds that is always a tag name (`<svelte:element this={…}>`). */
export function holdsMotionTag(n: ElementNode): boolean {
  return tagElements.has(n);
}

/** Framer props on a motion element besides the ones the action plays or reports (lowering's list, ir/lower MOTION_PROPS). */
const OTHER_MOTION_PROPS = new Set(['exit', 'custom', 'inherit', 'onAnimationStart', 'onTap', 'onTapStart', 'onTapCancel', 'onDragStart', 'onDragEnd', 'onDrag', 'onUpdate', 'onViewportEnter', 'onViewportLeave', 'transformTemplate']);

const isMotionProp = (name: string): boolean => ACTION_PROPS.has(name) || UNCONVERTED.has(name) || OTHER_MOTION_PROPS.has(name);

function bare(e: t.Expression): t.Expression {
  return t.isTSAsExpression(e) || t.isTSSatisfiesExpression(e) || t.isTSNonNullExpression(e) || t.isParenthesizedExpression(e) ? bare(e.expression) : e;
}

/** `{ div: motion.div, … }`: every entry the motion element of its own key. */
function motionTable(stmt: t.Statement, motionNames: ReadonlySet<string>): string | null {
  if (!t.isVariableDeclaration(stmt) || stmt.kind !== 'const' || stmt.declarations.length !== 1) return null;
  const d = stmt.declarations[0];
  if (!d || !t.isIdentifier(d.id) || !d.init) return null;
  const init = bare(d.init);
  if (!t.isObjectExpression(init) || !init.properties.length) return null;
  for (const p of init.properties) {
    if (!t.isObjectProperty(p) || p.computed) return null;
    const key = t.isIdentifier(p.key) ? p.key.name : t.isStringLiteral(p.key) ? p.key.value : null;
    const v = p.value;
    if (key === null || !t.isMemberExpression(v) || v.computed || !t.isIdentifier(v.object) || !motionNames.has(v.object.name) || !t.isIdentifier(v.property, { name: key })) return null;
  }
  return d.id.name;
}

/** A template node that is an element (every TNode object carries its `type`). */
function isElement(value: object): value is ElementNode {
  return Reflect.get(value, 'type') === 'element' && typeof Reflect.get(value, 'tag') === 'string' && Array.isArray(Reflect.get(value, 'attrs'));
}

/** The keys of a table motionTable accepted, in order. */
function tableKeys(stmt: t.Statement): string[] {
  const d = t.isVariableDeclaration(stmt) ? stmt.declarations[0] : undefined;
  const init = d?.init ? bare(d.init) : null;
  if (!t.isObjectExpression(init)) return [];
  return init.properties.flatMap((p) => (t.isObjectProperty(p) ? (t.isIdentifier(p.key) ? [p.key.name] : t.isStringLiteral(p.key) ? [p.key.value] : []) : []));
}

/** Every element of these templates rendered with this tag, or null when the name is read anywhere else. */
function elementsNamed(templates: TNode[], name: string): ElementNode[] | null {
  const out: ElementNode[] = [];
  let other = false;
  const visit = (value: unknown): void => {
    if (other || typeof value !== 'object' || value === null) return;
    if (Array.isArray(value)) {
      for (const v of value) visit(v);
      return;
    }
    if (t.isNode(value)) {
      t.traverseFast(value, (n) => {
        if ((t.isIdentifier(n) || t.isJSXIdentifier(n)) && n.name === name) other = true;
      });
      return;
    }
    if (isElement(value) && value.tag === name) out.push(value);
    for (const v of Object.values(value)) visit(v);
  };
  visit(templates);
  return other ? null : out;
}

function mentions(value: unknown, name: string, seen = new WeakSet<object>()): boolean {
  if (typeof value !== 'object' || value === null || seen.has(value)) return false;
  seen.add(value);
  if (t.isNode(value)) {
    let found = false;
    t.traverseFast(value, (n) => {
      if (t.isIdentifier(n) && n.name === name) found = true;
    });
    return found;
  }
  if (value instanceof Map) return [...value.values()].some((v) => mentions(v, name, seen));
  if (Array.isArray(value)) return value.some((v) => mentions(v, name, seen));
  return Object.values(value).some((v) => mentions(v, name, seen));
}

/** The attribute's Framer prop and its value, when it is one. */
function motionEntry(a: AttrNode): [string, t.Expression] | null {
  const name = a.kind === 'event' ? a.react : 'name' in a ? a.name : null;
  if (name === null || !isMotionProp(name)) return null;
  if (a.kind === 'static') return [name, t.stringLiteral(a.value)];
  if (a.kind === 'bool') return [name, t.booleanLiteral(true)];
  if (a.kind === 'expr') return [name, a.expr];
  if (a.kind === 'event') return [name, a.handler];
  return null;
}

/**
 * The module's other statements read the table only in types, as `keyof typeof table`: the rewrites that put its keys
 * there (`'div' | 'span'`), or null when one reads it otherwise.
 */
function keyofReads(stmts: t.Statement[], table: string, keys: string[]): (() => void)[] | null {
  const out: (() => void)[] = [];
  for (const stmt of stmts) {
    let other = false;
    t.traverse(stmt, (n, ancestors) => {
      if (other || !t.isIdentifier(n) || n.name !== table) return;
      const query = ancestors[ancestors.length - 1];
      const op = ancestors[ancestors.length - 2];
      const holder = ancestors[ancestors.length - 3];
      if (!query || !op || !holder || !t.isTSTypeQuery(query.node) || !t.isTSTypeOperator(op.node) || op.node.operator !== 'keyof') {
        other = true;
        return;
      }
      // each ancestor says where its child sits: the operator is `holder.node[holder.key][holder.index]`
      const at = holder.node;
      const key = holder.key;
      const index = holder.index;
      out.push(() => {
        const union = t.tsUnionType(keys.map((k) => t.tsLiteralType(t.stringLiteral(k))));
        const slot: unknown = Reflect.get(at, key);
        if (Array.isArray(slot) && index !== undefined) slot[index] = union;
        else Reflect.set(at, key, union);
      });
    });
    if (other) return null;
  }
  return out;
}

/**
 * `{...selected}` on a motion element, where `const selected = presets[style]` reads a module table whose every entry
 * is an object literal of the same Framer props (`{ initial: {…}, animate: {…}, exit: {…} }`, Magic UI's
 * hero-video-dialog): React passes exactly those props, so the element gets them as motion props written on it
 * (`initial: selected.initial`, …), which the Svelte action plays (a spread would land as plain attributes). Left as it
 * was (and reported as motion-spread) when an entry differs, holds anything else, or the element writes one of the same
 * props itself.
 */
export function resolveMotionSpreads(mod: ModuleIR): void {
  const tables = new Map<string, string[]>();
  for (const stmt of mod.moduleBody) {
    if (!t.isVariableDeclaration(stmt) || stmt.kind !== 'const' || stmt.declarations.length !== 1) continue;
    const d = stmt.declarations[0];
    const init = d?.init ? bare(d.init) : null;
    if (!d || !t.isIdentifier(d.id) || !t.isObjectExpression(init) || !init.properties.length) continue;
    let keys: string[] | null = null;
    for (const entry of init.properties) {
      const value = t.isObjectProperty(entry) && t.isExpression(entry.value) ? bare(entry.value) : null;
      const own = t.isObjectExpression(value) ? value.properties.map((p) => (t.isObjectProperty(p) && !p.computed && t.isIdentifier(p.key) && isMotionProp(p.key.name) ? p.key.name : null)) : null;
      if (!own || !own.length || own.some((k) => k === null)) {
        keys = null;
        break;
      }
      const sorted = own.flatMap((k) => (k === null ? [] : [k])).sort();
      if (keys && keys.join() !== sorted.join()) {
        keys = null;
        break;
      }
      keys = sorted;
    }
    if (keys) tables.set(d.id.name, keys);
  }
  if (!tables.size) return;
  for (const comp of mod.components) {
    for (const item of comp.items) {
      if (item.kind !== 'derived' || !t.isIdentifier(item.id)) continue;
      const init = bare(item.init);
      const table = t.isMemberExpression(init) && init.computed && t.isIdentifier(init.object) ? tables.get(init.object.name) : undefined;
      if (!table) continue;
      const name = item.id.name;
      const visit = (value: unknown): void => {
        if (typeof value !== 'object' || value === null || t.isNode(value)) return;
        if (Array.isArray(value)) {
          for (const v of value) visit(v);
          return;
        }
        if (isElement(value) && value.motion) {
          const motion = value.motion;
          const spread = value.attrs.find((a): a is Extract<AttrNode, { kind: 'spread' }> => a.kind === 'spread' && t.isIdentifier(a.expr, { name }));
          if (spread && !table.some((k) => k in motion)) {
            for (const k of table) motion[k] = t.memberExpression(cloneWithRefs(spread.expr, comp), t.identifier(k));
            value.attrs = value.attrs.filter((a) => a !== spread);
          }
        }
        for (const v of Object.values(value)) visit(v);
      };
      visit([comp.template, ...comp.fragments.map((f) => f.template)]);
    }
  }
}

/** Rewrites, in place, every such table the module reads only this way (see the file comment). */
export function resolveMotionTables(mod: ModuleIR): void {
  if (!mod.motionNames.size) return;
  for (const stmt of [...mod.moduleBody]) {
    const table = motionTable(stmt, mod.motionNames);
    if (!table || mod.exportedNames.has(table) || mentions(mod.hooks, table)) continue;
    const keys = tableKeys(stmt);
    const typeReads = keyofReads(mod.moduleBody.filter((s) => s !== stmt), table, keys);
    if (!typeReads) continue;
    const plans: (() => void)[] = [];
    let ok = true;
    for (const comp of mod.components) {
      const plan = componentPlan(comp, table);
      if (plan === null) {
        ok = false;
        break;
      }
      if (plan) plans.push(plan);
    }
    if (!ok || !plans.length) continue;
    for (const p of [...plans, ...typeReads]) p();
    mod.moduleBody.splice(mod.moduleBody.indexOf(stmt), 1);
  }
}

/**
 * The rewrite of one component's reads of the table (`false`: it reads none), or null when one is not
 * `const X = table[tag]` rendered only as `<X …>`.
 */
function componentPlan(comp: ComponentIR, table: string): (() => void) | false | null {
  const templates = [comp.template, ...comp.fragments.map((f) => f.template), ...(comp.markupValues ?? []).map((v) => v.template)];
  const reads = comp.items.filter((i) => mentions(i, table));
  if (!reads.length) return mentions([templates, comp.props, comp.keptMarkup ?? []], table) ? null : false;
  const steps: (() => void)[] = [];
  for (const item of reads) {
    if (item.kind !== 'derived' || !t.isIdentifier(item.id)) return null;
    const init = bare(item.init);
    if (!t.isMemberExpression(init) || !init.computed || !t.isIdentifier(init.object, { name: table })) return null;
    const tag = t.isExpression(init.property) ? bare(init.property) : null;
    // the tag is a name the component holds as a tag (its `as` prop): the element reads it there
    if (!t.isIdentifier(tag) || !comp.props.some((p) => p.local === tag.name)) return null;
    const name = item.id.name;
    if (comp.items.some((i) => i !== item && mentions(i, name))) return null;
    const elements = elementsNamed(templates, name);
    if (!elements?.length) return null;
    for (const el of elements) if (el.motion || el.attrs.some((a) => a.kind === 'slotProp')) return null;
    steps.push(() => {
      for (const el of elements) {
        const motion: Record<string, t.Expression> = {};
        const attrs: AttrNode[] = [];
        for (const a of el.attrs) {
          const entry = motionEntry(a);
          if (entry) motion[entry[0]] = entry[1];
          else attrs.push(a);
        }
        el.tag = tag.name;
        el.motion = motion;
        el.attrs = attrs;
        tagElements.add(el);
      }
      comp.items.splice(comp.items.indexOf(item), 1);
    });
  }
  // the table read anywhere but those items
  if (mentions([templates, comp.props, comp.keptMarkup ?? []], table)) return null;
  return () => {
    for (const s of steps) s();
  };
}
