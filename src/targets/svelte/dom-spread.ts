import * as t from '@babel/types';
import type { AttrNode } from '../../ir/model.js';
import { domAttributeName, REACT_ATTRIBUTE_NAMES } from '../../ir/dom.js';

/**
 * React's DOM props spread onto an element (`<div {...ctl.pointerHandlers}>`, `<li {...target(i)}>`). Svelte's spread
 * takes the DOM's names: `onPointerDown` would listen to an event named "PointerDown", `className` and `htmlFor` would
 * become attributes of those names, a style object would print "[object Object]" and an SVG element keeps
 * `strokeWidth` as written. An object written at the spread is rewritten with the DOM's names (staticDomProps); any
 * other object is renamed when it arrives (domProps, the helper a file declares when it spreads one).
 */

/** Names React spells otherwise than the attribute in more than case (Svelte lower-cases an HTML element's names). */
const HTML_NAMES = ['className', 'htmlFor', 'acceptCharset', 'httpEquiv'];
/** SVG's attribute names are case-sensitive: every name React spells otherwise. */
const SVG_NAMES = ['tabIndex', ...REACT_ATTRIBUTE_NAMES.filter((k) => /[-:]/.test(domAttributeName(k)) && !HTML_NAMES.includes(k))];
/** React's own keys, which never reach the element as attributes. */
const REACT_ONLY = ['key', 'ref', 'children', 'dangerouslySetInnerHTML', 'suppressHydrationWarning', 'suppressContentEditableWarning'];

const TEXT_INPUT_TYPES = new Set(['', 'text', 'search', 'email', 'url', 'tel', 'password', 'number', 'range', 'color', 'date', 'time', 'datetime-local', 'month', 'week']);

/** The DOM event React's onChange listens to on this element: a text field's is `input`. */
export function changeEvent(tag: string, attrs: readonly AttrNode[]): 'input' | 'change' {
  if (tag === 'textarea') return 'input';
  if (tag !== 'input') return 'change';
  const type = attrs.find((a) => a.kind === 'static' && a.name === 'type');
  const dynamic = attrs.some((a) => a.kind === 'expr' && a.name === 'type');
  if (dynamic) return 'input';
  return TEXT_INPUT_TYPES.has(type && type.kind === 'static' ? type.value : '') ? 'input' : 'change';
}

/** The Svelte name of a React event prop (`onDoubleClickCapture` → `ondblclickcapture`), or null for any other key. */
export function domEventKey(key: string, change: string): string | null {
  if (!/^on[A-Z]/.test(key)) return null;
  let name = key.slice(2);
  const capture = name.endsWith('Capture') && !/^(Got|Lost)PointerCapture$/.test(name);
  if (capture) name = name.slice(0, -7);
  const event = name === 'DoubleClick' ? 'dblclick' : name === 'Focus' ? 'focusin' : name === 'Blur' ? 'focusout' : name === 'Change' ? change : name.toLowerCase();
  return `on${event}${capture ? 'capture' : ''}`;
}

/** The attribute a React DOM prop becomes on this element (`className` → `class`; on SVG `strokeWidth` → `stroke-width`). */
function attributeKey(key: string, svg: boolean): string {
  if (HTML_NAMES.includes(key) || (svg && SVG_NAMES.includes(key))) return domAttributeName(key);
  return key;
}

/**
 * The name a caller gives an attribute it passes to a component whose props are an element's attributes
 * (`<Field htmlFor="email" />`, Field spreading its rest onto a <label>): the attribute's own name, as Svelte's
 * attribute types and the element take it (`for`, `tabindex`, on SVG `stroke-width`). A prop the component declares
 * itself keeps its name; React's `defaultValue` and `defaultChecked` are Svelte's too.
 */
export function inheritedAttributeName(key: string, svg: boolean): string {
  if (key === 'defaultValue' || key === 'defaultChecked') return key;
  if (!svg && SVG_NAMES.includes(key) && key !== 'tabIndex') return key;
  return domAttributeName(key);
}

const keyOf = (p: t.ObjectProperty): string | null => (p.computed ? null : t.isIdentifier(p.key) ? p.key.name : t.isStringLiteral(p.key) ? p.key.value : null);

/**
 * An object (or a choice of objects) written at the spread, rewritten with the DOM's names: the copy, or null when a
 * part of it is not a plain object of known keys (a spread inside, a computed key, a method). `dropped` collects React's
 * own keys it leaves out; `style` wraps a style value (as the helper toStyleString).
 */
export function staticDomProps(e: t.Expression, svg: boolean, change: string, style: (value: t.Expression) => t.Expression, dropped: string[]): t.Expression | null {
  // nothing to spread (`busy ? { role: 'progressbar' } : null`)
  if (t.isNullLiteral(e) || t.isIdentifier(e, { name: 'undefined' }) || t.isBooleanLiteral(e, { value: false })) return e;
  if (t.isConditionalExpression(e)) {
    const a = staticDomProps(e.consequent, svg, change, style, dropped);
    const b = a && staticDomProps(e.alternate, svg, change, style, dropped);
    return a && b ? t.conditionalExpression(e.test, a, b) : null;
  }
  if (t.isLogicalExpression(e) && e.operator === '&&') {
    const right = staticDomProps(e.right, svg, change, style, dropped);
    return right ? t.logicalExpression('&&', e.left, right) : null;
  }
  if (t.isParenthesizedExpression(e)) return staticDomProps(e.expression, svg, change, style, dropped);
  if (!t.isObjectExpression(e)) return null;
  const out: t.ObjectProperty[] = [];
  for (const p of e.properties) {
    if (!t.isObjectProperty(p) || !t.isExpression(p.value)) return null;
    const key = keyOf(p);
    if (key === null) return null;
    if (REACT_ONLY.includes(key)) {
      dropped.push(key);
      continue;
    }
    const dom = key === 'style' ? key : (domEventKey(key, change) ?? attributeKey(key, svg));
    const value = key === 'style' ? style(p.value) : p.value;
    const name = /^[A-Za-z_$][\w$]*$/.test(dom) ? t.identifier(dom) : t.stringLiteral(dom);
    out.push(t.objectProperty(name, value, false, t.isIdentifier(name) && t.isIdentifier(value, { name: dom })));
  }
  return t.objectExpression(out);
}

/**
 * Whether an object written in the source (a constant's literal) has only names the element takes as they are: no
 * React event or attribute name to rename, no style, none of React's own keys (`{ initial: …, animate: … }`, `{ role,
 * 'aria-label': … }`). Such an object is spread as it is.
 */
export function alreadyDomNamed(obj: t.ObjectExpression, svg: boolean, change: string): boolean {
  return obj.properties.every((p) => {
    if (!t.isObjectProperty(p)) return false;
    const key = keyOf(p);
    if (key === null || key === 'style' || REACT_ONLY.includes(key)) return false;
    return (domEventKey(key, change) ?? attributeKey(key, svg)) === key;
  });
}

/** The helper renaming an object of React DOM props when it arrives (needs toStyleString); `svg`: SVG's names too. */
export function domPropsSource(svg: boolean): string {
  const names = [...HTML_NAMES, ...(svg ? SVG_NAMES : [])].map((k) => {
    const v = domAttributeName(k);
    return `${k}: '${v}'`;
  });
  return [
    `/** React's names for the attributes ${svg ? 'an element' : 'an HTML element'} spells otherwise (Svelte lower-cases an HTML element's names itself). */`,
    `const DOM_NAMES: Record<string, string> = { ${names.join(', ')} };`,
    `const REACT_KEYS = new Set([${REACT_ONLY.map((k) => `'${k}'`).join(', ')}]);`,
    '/**',
    " * React's DOM props as Svelte's spread takes them: the attribute's own name, handlers named by their DOM event in",
    " * lower case (React's onFocus and onBlur bubble: focusin and focusout; its onChange is `change`, a text field's",
    " * `input`), a style object as a style attribute. React's own keys (key, ref, children) are not attributes.",
    ' */',
    "function domProps(props: object | null | undefined, change = 'change'): Record<string, unknown> {",
    '  const out: Record<string, unknown> = {};',
    '  for (const [key, value] of Object.entries(props ?? {})) {',
    '    if (REACT_KEYS.has(key)) continue;',
    '    if (/^on[A-Z]/.test(key)) {',
    '      let name = key.slice(2);',
    "      const capture = name.endsWith('Capture') && !/^(Got|Lost)PointerCapture$/.test(name);",
    '      if (capture) name = name.slice(0, -7);',
    "      const event = name === 'DoubleClick' ? 'dblclick' : name === 'Focus' ? 'focusin' : name === 'Blur' ? 'focusout' : name === 'Change' ? change : name.toLowerCase();",
    "      out[`on${event}${capture ? 'capture' : ''}`] = value;",
    "    } else if (key === 'style' && value !== null && typeof value === 'object') out.style = toStyleString(Object.fromEntries(Object.entries(value)));",
    '    else out[DOM_NAMES[key] ?? key] = value;',
    '  }',
    '  return out;',
    '}',
  ].join('\n');
}
