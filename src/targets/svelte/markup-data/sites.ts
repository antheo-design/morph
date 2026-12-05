import * as t from '@babel/types';
import { childAt, isNodeValue, setChildAt } from '../../../ir/walk.js';
import { MARKUP_ELEMENT_TYPE, MARKUP_TYPE, MARKUP_VIEW } from './helper.js';

/**
 * Elements that script code builds (Svelte, markup as data). Each JSX element or fragment written in script code is a
 * site: the code keeps running as written, and the site becomes a plain record, `{ draw: site, key, ...values }`, the
 * values being every `{expression}` the element holds, evaluated where React evaluated them. The site itself becomes
 * a snippet that reads only its record and module names: `{#snippet site(el: MarkupElement & { … })}`. A child value
 * is drawn by the conversion's MarkupView, which renders it as React renders a child.
 */

export interface SiteContext {
  /** names the snippets may read (imports and module-level declarations): a tag must be one of these or a DOM tag */
  moduleNames: ReadonlySet<string>;
  /** local names bound to framer-motion's `motion` */
  motionNames: ReadonlySet<string>;
  /** the component's props that hold a snippet in Svelte (children, markup props): not a value a record can draw */
  snippetProps: ReadonlySet<string>;
  /** names already used in the file; a site name taken is added */
  taken: { has: (name: string) => boolean; add: (name: string) => void };
  /** the type React's checker gives the expression (null when unknown or `any`) */
  typeOf: (e: t.Expression) => t.TSType | null;
  /** the site names start with it (`rows` → `rowsItem`) */
  prefix: string;
  /** the code runs in the script (a kept value), not in markup (where a parameter's written type is dropped) */
  script: boolean;
}

export interface Site {
  name: string;
  /** `(el: MarkupElement & { … }) => <markup>`: the site as a render helper, lowered to a snippet by the caller */
  fn: t.ArrowFunctionExpression;
}

/** `view`: a site draws a child value through MarkupView (and its record type names `Markup`). */
export type SiteResult = { ok: true; sites: Site[]; view: boolean; commit: () => void } | { ok: false; reason: string; node: t.Node };

interface Hole {
  /** the record's field */
  field: string;
  value: t.Expression;
  type: t.TSType;
}

class Refusal extends Error {
  constructor(
    readonly reason: string,
    readonly node: t.Node,
  ) {
    super(reason);
  }
}

const isJsx = (n: unknown): n is t.JSXElement | t.JSXFragment => isNodeValue(n) && (t.isJSXElement(n) || t.isJSXFragment(n));

/** A text-like type (string, number, their literals): drawn as text, not through MarkupView. */
export function textType(type: t.TSType): boolean {
  if (t.isTSStringKeyword(type) || t.isTSNumberKeyword(type)) return true;
  if (t.isTSLiteralType(type)) return t.isStringLiteral(type.literal) || t.isNumericLiteral(type.literal) || t.isTemplateLiteral(type.literal);
  if (t.isTSUnionType(type)) return type.types.every(textType);
  return false;
}

function literal(e: t.Node): boolean {
  return t.isStringLiteral(e) || t.isNumericLiteral(e) || t.isBooleanLiteral(e) || t.isNullLiteral(e);
}

function fieldName(raw: string, used: Set<string>): string {
  const base = raw.replace(/[^A-Za-z0-9_$]+(.)?/g, (_, c: string | undefined) => (c ? c.toUpperCase() : '')).replace(/^[^A-Za-z_$]+/, '') || 'value';
  let name = base === 'draw' || base === 'key' ? `${base}Value` : base;
  for (let i = 2; used.has(name); i++) name = `${base}${i}`;
  used.add(name);
  return name;
}

function rootName(name: t.JSXIdentifier | t.JSXMemberExpression | t.JSXNamespacedName): string | null {
  if (t.isJSXIdentifier(name)) return name.name;
  if (t.isJSXMemberExpression(name)) return rootName(name.object);
  return null;
}

/** The element's attributes and children, and its nested elements' (not the expressions inside them), in order. */
function holesOf(root: t.JSXElement | t.JSXFragment): (t.JSXAttribute | t.JSXSpreadAttribute | t.JSXExpressionContainer | t.JSXSpreadChild | t.JSXElement)[] {
  const out: (t.JSXAttribute | t.JSXSpreadAttribute | t.JSXExpressionContainer | t.JSXSpreadChild | t.JSXElement)[] = [];
  const walk = (n: t.JSXElement | t.JSXFragment): void => {
    if (t.isJSXElement(n)) {
      out.push(n);
      for (const a of n.openingElement.attributes) out.push(a);
    }
    for (const c of n.children) {
      if (isJsx(c)) walk(c);
      else if (t.isJSXExpressionContainer(c) || t.isJSXSpreadChild(c)) out.push(c);
    }
  };
  walk(root);
  return out;
}

/**
 * Plans every site in `roots` (statements or expressions): nothing changes until `commit` runs, so a refusal leaves
 * the code as it was.
 */
export function planSites(roots: t.Node[], ctx: SiteContext): SiteResult {
  const sites: Site[] = [];
  const replacements: (() => void)[] = [];
  let view = false;
  const siteName = (): string => {
    const base = `${ctx.prefix}Item`;
    let name = base;
    for (let i = 2; ctx.taken.has(name); i++) name = `${base}${i}`;
    ctx.taken.add(name);
    return name;
  };

  const plan = (root: t.JSXElement | t.JSXFragment): t.ObjectExpression => {
    const name = siteName();
    const template = t.cloneNode(root, true);
    const original = holesOf(root);
    const copy = holesOf(template);
    const holes: Hole[] = [];
    const used = new Set<string>();
    let key: t.Expression | null = null;
    const nested: t.Expression[] = [];
    original.forEach((o, i) => {
      const c = copy[i];
      if (!c) throw new Refusal('the element changed while it was read', o);
      if (t.isJSXElement(o)) {
        const tag = rootName(o.openingElement.name);
        if (tag === null) throw new Refusal('a namespaced tag', o);
        if (ctx.motionNames.has(tag)) throw new Refusal(`a motion element (<${tag}.…>) built in script code: its animation needs the element in a template`, o);
        if (/^[A-Z]/.test(tag) || t.isJSXMemberExpression(o.openingElement.name)) {
          if (!ctx.moduleNames.has(tag)) throw new Refusal(`<${tag}> is picked by the component at run time; a snippet that draws a record reads only module names`, o);
        }
        return;
      }
      if (t.isJSXSpreadChild(o)) throw new Refusal('a spread child ({...list})', o);
      if (t.isJSXSpreadAttribute(o) && t.isJSXSpreadAttribute(c)) {
        const type = ctx.typeOf(o.argument);
        if (!type) throw new Refusal('the spread props have no type React knows', o);
        const field = fieldName('props', used);
        holes.push({ field, value: o.argument, type });
        c.argument = t.memberExpression(t.identifier('el'), t.identifier(field));
        return;
      }
      if (t.isJSXAttribute(o) && t.isJSXAttribute(c)) {
        const attr = t.isJSXIdentifier(o.name) ? o.name.name : `${o.name.namespace.name}:${o.name.name.name}`;
        const value = o.value;
        if (attr === 'key' && !(t.isJSXElement(root) && root.openingElement.attributes.includes(o))) {
          // a key on an element nested in the one built, in a fixed place (not a list's row): React remounts that element
          // when the key changes, and the snippet's `{#key}` around it does the same (lowering makes the keyed element a
          // `keyed` node); the key is a value of the record, read when the element is built, as React reads it
          if (inFunctionOf(root, o)) throw new Refusal('a key on an element inside the one built: it would remount that element when the key changes', o);
        } else if (attr === 'key') {
          key = t.isJSXExpressionContainer(value) && t.isExpression(value.expression) ? value.expression : t.isStringLiteral(value) ? value : null;
          const holder = t.isJSXElement(template) ? template.openingElement : null;
          if (holder) holder.attributes = holder.attributes.filter((a) => a !== c);
          return;
        }
        if (attr === 'ref') throw new Refusal('a ref on an element built in script code', o);
        if (!t.isJSXExpressionContainer(value) || !t.isExpression(value.expression) || literal(value.expression)) {
          if (isJsx(value)) throw new Refusal('markup passed as an attribute', o);
          return;
        }
        if (isJsx(value.expression) || t.isArrowFunctionExpression(value.expression) && isJsx(value.expression.body)) throw new Refusal(`markup passed as the attribute ${attr}`, o);
        let jsx = false;
        t.traverseFast(value.expression, (n) => {
          if (isJsx(n)) jsx = true;
        });
        if (jsx) throw new Refusal(`markup inside the attribute ${attr}`, o);
        const type = ctx.typeOf(value.expression);
        if (!type) throw new Refusal(`the value of ${attr} has no type React knows`, o);
        const field = fieldName(attr, used);
        // a handler whose parameters React typed from the prop it was passed to (`onChange={(val) => …}`): a record gives
        // them no context, so in script code each parameter is written with React's type (the script maps React's
        // types); markup drops a parameter's written type, so there it would not type-check: not converted
        const fn = value.expression;
        if ((t.isArrowFunctionExpression(fn) || t.isFunctionExpression(fn)) && fn.params.length) {
          if (!ctx.script) throw new Refusal(`the handler ${attr} takes parameters typed by the element or prop it is passed to, which a record in markup does not carry`, o);
          for (const p of fn.params) {
            if (!t.isIdentifier(p)) throw new Refusal(`the handler ${attr} destructures its parameters`, o);
            if (p.typeAnnotation) continue;
            const pt = ctx.typeOf(p);
            if (!pt) throw new Refusal(`a parameter of the handler ${attr} has no type React knows`, o);
            replacements.push(() => {
              p.typeAnnotation = t.tsTypeAnnotation(pt);
            });
          }
        }
        holes.push({ field, value: fn, type });
        if (t.isJSXExpressionContainer(c.value)) c.value.expression = t.memberExpression(t.identifier('el'), t.identifier(field));
        return;
      }
      if (t.isJSXExpressionContainer(o) && t.isJSXExpressionContainer(c)) {
        if (t.isJSXEmptyExpression(o.expression)) return;
        const e = o.expression;
        if (t.isStringLiteral(e) || t.isNumericLiteral(e) || t.isTemplateLiteral(e) && !e.expressions.length) return;
        if (t.isIdentifier(e) && ctx.snippetProps.has(e.name)) throw new Refusal(`${e.name} is markup the component is given (a snippet in Svelte), held in an element built in script code`, o);
        const inferred = ctx.typeOf(e);
        const asText = inferred !== null && textType(inferred) && !isJsx(e);
        const field = fieldName('child', used);
        // `{<b/>}` is an element of its own; markup inside a value (`{open ? <A/> : null}`) is planned below
        const own = isJsx(e) ? plan(e) : e;
        holes.push({ field, value: own, type: asText && inferred ? inferred : t.tsTypeReference(t.identifier(MARKUP_TYPE)) });
        if (own === e) nested.push(e);
        const read = t.memberExpression(t.identifier('el'), t.identifier(field));
        if (asText) c.expression = read;
        else {
          view = true;
          replaceChild(template, c, t.jsxElement(t.jsxOpeningElement(t.jsxIdentifier(MARKUP_VIEW), [t.jsxAttribute(t.jsxIdentifier('value'), t.jsxExpressionContainer(read))], true), null, [], true));
        }
      }
    });
    const param = t.identifier('el');
    const element = t.tsTypeReference(t.identifier(MARKUP_ELEMENT_TYPE));
    param.typeAnnotation = t.tsTypeAnnotation(holes.length ? t.tsIntersectionType([element, t.tsTypeLiteral(holes.map((h) => t.tsPropertySignature(t.identifier(h.field), t.tsTypeAnnotation(h.type))))]) : element);
    sites.push({ name, fn: t.arrowFunctionExpression([param], template) });
    const record = t.objectExpression([
      t.objectProperty(t.identifier('draw'), t.identifier(name)),
      ...(key ? [t.objectProperty(t.identifier('key'), key)] : []),
      ...holes.map((h) => t.objectProperty(t.identifier(h.field), h.value, false, t.isIdentifier(h.value, { name: h.field }))),
    ]);
    // markup inside the values (`{open ? <A/> : <B/>}`): sites of their own, in the record
    for (const e of nested) visit(e);
    return record;
  };

  const visit = (node: t.Node): void => {
    for (const key of t.VISITOR_KEYS[node.type] ?? []) {
      const value = childAt(node, key);
      if (Array.isArray(value)) {
        value.forEach((child: unknown, i) => {
          if (isJsx(child)) {
            const record = plan(child);
            replacements.push(() => {
              value[i] = record;
            });
          } else if (isNodeValue(child)) visit(child);
        });
      } else if (isJsx(value)) {
        const record = plan(value);
        replacements.push(() => setChildAt(node, key, record));
      } else if (isNodeValue(value)) visit(value);
    }
  };

  try {
    for (const root of roots) {
      if (isJsx(root)) throw new Refusal('an element at the root of the code', root);
      visit(root);
    }
  } catch (error) {
    if (error instanceof Refusal) return { ok: false, reason: error.reason, node: error.node };
    throw error;
  }
  return {
    ok: true,
    sites,
    view,
    commit: () => {
      for (const r of replacements) r();
    },
  };
}

/** Replaces a child of the template copy (found by identity anywhere under it). */
function replaceChild(root: t.JSXElement | t.JSXFragment, child: t.JSXExpressionContainer, by: t.JSXElement): void {
  const walk = (n: t.JSXElement | t.JSXFragment): boolean => {
    const at = n.children.indexOf(child);
    if (at >= 0) {
      n.children[at] = by;
      return true;
    }
    return n.children.some((c) => isJsx(c) && walk(c));
  };
  walk(root);
}

/** React's element types written in the code (`ReactNode`, `React.ReactElement`, `JSX.Element`) as `Markup`. */
export function markupTypes(roots: t.Node[]): boolean {
  let changed = false;
  const names = new Set(['ReactNode', 'ReactElement', 'Element', 'ReactChild']);
  for (const root of roots) {
    t.traverseFast(root, (n) => {
      if (!t.isTSTypeReference(n)) return;
      const name = n.typeName;
      const last = t.isIdentifier(name) ? name.name : name.right.name;
      const qualifier = t.isTSQualifiedName(name) && t.isIdentifier(name.left) ? name.left.name : null;
      if (!names.has(last) || (last === 'Element' && qualifier !== 'JSX') || (qualifier !== null && qualifier !== 'React' && qualifier !== 'JSX')) return;
      n.typeName = t.identifier(MARKUP_TYPE);
      n.typeParameters = null;
      changed = true;
    });
  }
  return changed;
}

/** Whether `node` sits inside a function written within `root` (a `.map` row's callback): not a fixed place of it. */
function inFunctionOf(root: t.Node, node: t.Node): boolean {
  let found = false;
  t.traverseFast(root, (n) => {
    if (found || n === root || !t.isFunction(n)) return;
    t.traverseFast(n, (m) => {
      if (m === node) found = true;
    });
  });
  return found;
}
