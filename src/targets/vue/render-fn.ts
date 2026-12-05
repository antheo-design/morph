import * as t from '@babel/types';
import type { AttrNode, TNode } from '../../ir/model.js';
import { domAttributeName, domEventName, isDomEventProp } from '../../ir/dom.js';
import { containsJSX } from '../../ir/lower.js';
import { isStringy, numericLiteral, reactStyleValue, styleKey } from '../../ir/style.js';
import { vueDomEvent } from './events.js';

/**
 * Markup held as a value (ModuleIR.markupValues, ComponentIR.markupValues) as a Vue functional component:
 * `() => h(Layers, { size: 14 })`. The markup is written with `h()` as Vue's own render functions are: elements and
 * components with their props, text, values, choices (`a ? h(…) : null`) and lists (`items.map((item) => h(…))`).
 * Anything else (a style object that needs units, refs, slots, Framer Motion) has no form here: null, and the caller
 * reports it. `clone` copies each expression of the markup (a component's keeps what its names are bound to).
 */
export function renderFunction(template: TNode, clone: <T extends t.Node>(node: T) => T = (node) => t.cloneNode(node, true)): t.ArrowFunctionExpression | null {
  const body = new RenderWriter(clone).vnode(template);
  return body ? t.arrowFunctionExpression([], body) : null;
}

const h = (args: t.Expression[]): t.CallExpression => t.callExpression(t.identifier('h'), args);

function key(name: string): t.Identifier | t.StringLiteral {
  return /^[A-Za-z_$][\w$]*$/.test(name) ? t.identifier(name) : t.stringLiteral(name);
}

class RenderWriter {
  constructor(private readonly clone: <T extends t.Node>(node: T) => T) {}

  /** One child, or several as an array (null renders nothing). */
  vnode(n: TNode): t.Expression | null {
    const list = this.vnodes(n);
    if (!list) return null;
    if (list.length === 1 && list[0]) return list[0];
    return list.length ? t.arrayExpression(list) : t.nullLiteral();
  }

  private vnodes(n: TNode): t.Expression[] | null {
    switch (n.type) {
      case 'text':
        return [t.stringLiteral(n.value)];
      case 'expr':
        // a value rendered where React renders it: Vue renders null, undefined and booleans as nothing too
        return n.markup ? null : [this.clone(n.expr)];
      case 'fragment':
        return this.children(n.children);
      case 'if': {
        let out: t.Expression = t.nullLiteral();
        for (const b of [...n.branches].reverse()) {
          const value = this.vnode({ type: 'fragment', children: b.children });
          if (!value) return null;
          out = b.test ? t.conditionalExpression(this.clone(b.test), value, out) : value;
        }
        return [out];
      }
      case 'for': {
        const item = n.item;
        if (n.locals.length || !(t.isIdentifier(item) || t.isObjectPattern(item) || t.isArrayPattern(item))) return null;
        const child = this.vnode({ type: 'fragment', children: n.children });
        if (!child) return null;
        const params: (t.Identifier | t.ObjectPattern | t.ArrayPattern)[] = [this.clone(item)];
        if (n.index) params.push(t.identifier(n.index));
        return [t.callExpression(t.memberExpression(this.clone(n.iterable), t.identifier('map')), [t.arrowFunctionExpression(params, child)])];
      }
      case 'element': {
        const e = this.element(n);
        return e ? [e] : null;
      }
      default:
        return null;
    }
  }

  private children(list: TNode[]): t.Expression[] | null {
    const out: t.Expression[] = [];
    for (const c of list) {
      const v = this.vnodes(c);
      if (!v) return null;
      out.push(...v);
    }
    return out;
  }

  private element(n: Extract<TNode, { type: 'element' }>): t.Expression | null {
    if (n.motion || n.portal || n.tag.includes('.')) return null;
    const props = this.propsOf(n.attrs, !!n.component);
    if (!props) return null;
    const kids = this.children(n.children);
    if (!kids) return null;
    const type = n.component ? t.identifier(n.tag) : t.stringLiteral(n.tag);
    const args: t.Expression[] = [type];
    if (props.properties.length || kids.length) args.push(props.properties.length ? props : t.nullLiteral());
    // a component takes its children as the default slot; an element as its own children
    if (kids.length) args.push(n.component ? t.objectExpression([t.objectProperty(t.identifier('default'), t.arrowFunctionExpression([], t.arrayExpression(kids)))]) : t.arrayExpression(kids));
    return h(args);
  }

  private propsOf(attrs: AttrNode[], component: boolean): t.ObjectExpression | null {
    const out: (t.ObjectProperty | t.SpreadElement)[] = [];
    for (const a of attrs) {
      switch (a.kind) {
        case 'static':
          out.push(t.objectProperty(key(a.name), t.stringLiteral(a.value)));
          break;
        case 'bool':
          out.push(t.objectProperty(key(a.name), t.booleanLiteral(true)));
          break;
        case 'expr':
          out.push(t.objectProperty(key(a.name), this.clone(a.expr)));
          break;
        case 'spread':
          out.push(t.spreadElement(this.clone(a.expr)));
          break;
        case 'event': {
          if (component) {
            out.push(t.objectProperty(key(`${a.react}${a.capture && !a.react.endsWith('Capture') ? 'Capture' : ''}`), this.clone(a.handler)));
            break;
          }
          // an element listens to the DOM event React's handler stands for (`onChange` on a text field is `input`,
          // `onDoubleClick` is `dblclick`), focus bubbling and wheel and touch passive as React's (targets/vue/events)
          const { event, passive } = vueDomEvent(a.name);
          out.push(t.objectProperty(key(`on${event.charAt(0).toUpperCase()}${event.slice(1)}${passive ? 'Passive' : ''}${a.capture ? 'Capture' : ''}`), this.clone(a.handler)));
          break;
        }
        case 'style': {
          // a style string, or an object of values that are strings: the same in Vue. A number written as a literal
          // takes React's unit here (`fontSize: 11` is '11px', `fontWeight: 600` stays 600); any other number would
          // need a unit chosen at run time, which has no form here
          const e = a.expr;
          if (t.isStringLiteral(e)) {
            out.push(t.objectProperty(t.identifier('style'), this.clone(e)));
            break;
          }
          if (!t.isObjectExpression(e)) return null;
          const style: t.ObjectProperty[] = [];
          for (const p of e.properties) {
            const name = t.isObjectProperty(p) ? styleKey(p) : null;
            if (!t.isObjectProperty(p) || name === null || !t.isExpression(p.value)) return null;
            const n = numericLiteral(p.value);
            const value = n !== null ? reactStyleValue(name, n) : isStringy(p.value) ? this.clone(p.value) : null;
            if (value === null) return null;
            const literal = (v: number): t.Expression => (v < 0 ? t.unaryExpression('-', t.numericLiteral(-v)) : t.numericLiteral(v));
            style.push(t.objectProperty(key(name), typeof value === 'number' ? literal(value) : typeof value === 'string' ? t.stringLiteral(value) : value));
          }
          out.push(t.objectProperty(t.identifier('style'), t.objectExpression(style)));
          break;
        }
        default:
          return null;
      }
    }
    return t.objectExpression(out);
  }
}

/**
 * A module function kept as code that returns markup (`export function renderIcon(icon, size): ReactNode`, exported for
 * other files, or read by other module code) as Vue writes markup held as a value: each element it returns is a
 * functional component (`() => h(Icon, { size })`), and React's element test (`isValidElement(x)`) is the test for one
 * (`typeof x === 'function'`). The function keeps its parameters, so the files that import it call it as before, and a
 * template renders what it returns as markup (`<component :is>`), as a value React's types say may be an element.
 * Null (the statement stays, and is reported) when the function builds elements anywhere but in what it returns (a
 * nested function, a local, an argument), or an element has no exact `h()` form here (see RenderCallWriter).
 * `elementTest` says whether a callee is React's `isValidElement`.
 */
export function renderHelperValue(stmt: t.Statement, elementTest: (callee: t.Node) => boolean): t.Statement | null {
  const copy = t.cloneNode(stmt, true);
  const decl = t.isExportNamedDeclaration(copy) ? copy.declaration : copy;
  let fn: t.Function | null = null;
  if (t.isFunctionDeclaration(decl)) fn = decl;
  else if (t.isVariableDeclaration(decl) && decl.kind === 'const' && decl.declarations.length === 1) {
    let init = decl.declarations[0]?.init;
    while (init && (t.isTSAsExpression(init) || t.isTSSatisfiesExpression(init) || t.isParenthesizedExpression(init))) init = init.expression;
    if (t.isArrowFunctionExpression(init) || t.isFunctionExpression(init)) fn = init;
  }
  if (!fn || fn.async || fn.generator || !containsJSX(fn.body)) return null;
  // `h` is Vue's: a name of the function's own that is `h` (a height parameter) would hide it
  let ownH = false;
  t.traverseFast(fn, (n) => {
    if (t.isIdentifier(n, { name: 'h' })) ownH = true;
  });
  if (ownH) return null;
  const writer = new RenderCallWriter();
  if (t.isExpression(fn.body)) {
    const body = writer.value(fn.body);
    if (!body) return null;
    fn.body = body;
  } else {
    // the function's own returns (a nested function's are its own)
    const returns: t.ReturnStatement[] = [];
    const find = (n: t.Node): void => {
      if (t.isFunction(n) || t.isClass(n)) return;
      if (t.isReturnStatement(n)) returns.push(n);
      for (const key of t.VISITOR_KEYS[n.type] ?? []) {
        const child: unknown = Reflect.get(n, key);
        for (const c of Array.isArray(child) ? child : [child]) if (t.isNode(c)) find(c);
      }
    };
    for (const s of fn.body.body) find(s);
    for (const r of returns) {
      if (!r.argument) continue;
      const value = writer.value(r.argument);
      if (!value) return null;
      r.argument = value;
    }
  }
  if (containsJSX(fn)) return null;
  // React's element test, on a value this function hands back as markup: a functional component is a function
  const tests = (n: t.Node): void => {
    for (const key of t.VISITOR_KEYS[n.type] ?? []) {
      const child: unknown = Reflect.get(n, key);
      const list = Array.isArray(child) ? child : [child];
      list.forEach((c: unknown, i) => {
        if (!t.isNode(c)) return;
        const arg = t.isCallExpression(c) && c.arguments.length === 1 && elementTest(c.callee) ? c.arguments[0] : undefined;
        const swapped = arg && t.isExpression(arg) ? t.binaryExpression('===', t.unaryExpression('typeof', arg), t.stringLiteral('function')) : c;
        if (Array.isArray(child)) child[i] = swapped;
        else Reflect.set(n, key, swapped);
        tests(swapped);
      });
    }
  };
  tests(fn);
  return copy;
}

/**
 * Markup a module function returns, written with `h()`: elements with attributes whose browser name is known (React's
 * names mapped as templates map them), standard DOM events, a style string, components with plain props, text and
 * literal children. Anything else (a ref, a style object, an expression child whose value may itself be markup, an
 * element inside an argument) has no exact form here: null.
 */
class RenderCallWriter {
  /** A returned value: each element in it (through choices) becomes a functional component; null when one cannot. */
  value(e: t.Expression): t.Expression | null {
    if (t.isJSXElement(e) || t.isJSXFragment(e)) {
      const body = this.node(e);
      return body ? t.arrowFunctionExpression([], body) : null;
    }
    if (t.isParenthesizedExpression(e)) return this.value(e.expression);
    if (t.isConditionalExpression(e)) {
      if (containsJSX(e.test)) return null;
      const yes = this.value(e.consequent);
      const no = this.value(e.alternate);
      return yes && no ? t.conditionalExpression(e.test, yes, no) : null;
    }
    if (t.isLogicalExpression(e)) {
      const left = this.value(e.left);
      const right = this.value(e.right);
      return left && right ? t.logicalExpression(e.operator, left, right) : null;
    }
    return containsJSX(e) ? null : e;
  }

  private node(e: t.JSXElement | t.JSXFragment): t.Expression | null {
    const kids = this.children(t.react.buildChildren(e));
    if (!kids) return null;
    if (t.isJSXFragment(e)) return t.arrayExpression(kids);
    const name = e.openingElement.name;
    if (!t.isJSXIdentifier(name)) return null;
    const component = /^[A-Z_$]/.test(name.name);
    const props = this.props(e.openingElement.attributes, component, name.name);
    if (!props) return null;
    const args: t.Expression[] = [component ? t.identifier(name.name) : t.stringLiteral(name.name)];
    if (props.properties.length || kids.length) args.push(props.properties.length ? props : t.nullLiteral());
    // a component takes its children as the default slot; an element as its own children
    if (kids.length) args.push(component ? t.objectExpression([t.objectProperty(t.identifier('default'), t.arrowFunctionExpression([], t.arrayExpression(kids)))]) : t.arrayExpression(kids));
    return h(args);
  }

  private children(list: ReturnType<typeof t.react.buildChildren>): t.Expression[] | null {
    const out: t.Expression[] = [];
    for (const c of list) {
      if (t.isJSXElement(c) || t.isJSXFragment(c)) {
        const v = this.node(c);
        if (!v) return null;
        out.push(v);
      } else if (t.isStringLiteral(c) || t.isNumericLiteral(c) || (t.isTemplateLiteral(c) && !containsJSX(c))) out.push(c);
      // any other value may be markup held as a value, which `h()` children would print as text
      else return null;
    }
    return out;
  }

  private props(attrs: (t.JSXAttribute | t.JSXSpreadAttribute)[], component: boolean, tag: string): t.ObjectExpression | null {
    const out: t.ObjectProperty[] = [];
    for (const a of attrs) {
      if (!t.isJSXAttribute(a) || !t.isJSXIdentifier(a.name)) return null;
      const react = a.name.name;
      if (react === 'ref' || react === 'dangerouslySetInnerHTML' || react === 'suppressHydrationWarning' || react === 'children') return null;
      const v = a.value;
      const value: t.Expression | null = v === null || v === undefined ? t.booleanLiteral(true) : t.isStringLiteral(v) ? v : t.isJSXExpressionContainer(v) && t.isExpression(v.expression) && !containsJSX(v.expression) ? v.expression : null;
      if (!value) return null;
      // a component's props pass as written; its class and style are the element's, which this form does not merge
      if (component) {
        if (react === 'className' || react === 'style' || react === 'key') return null;
        out.push(t.objectProperty(key(react), value, false, t.isIdentifier(value, { name: react })));
        continue;
      }
      if (react === 'style' && !t.isStringLiteral(value)) return null;
      if (/^on[A-Z]/.test(react)) {
        if (!isDomEventProp(react) || !t.isExpression(value)) return null;
        // React's onFocus / onBlur bubble and its wheel and touch listeners are passive (targets/vue/events)
        const { event, passive } = vueDomEvent(domEventName(react, tag, attrs));
        out.push(t.objectProperty(key(`on${event.charAt(0).toUpperCase()}${event.slice(1)}${passive ? 'Passive' : ''}`), value));
        continue;
      }
      const name = domAttributeName(react);
      // a name React passes on as written is lower case (`role`, `aria-hidden`), or SVG's own (`viewBox`)
      if (name === react && /[A-Z]/.test(react) && !SVG_CASED.has(react)) return null;
      out.push(t.objectProperty(key(name), value));
    }
    return t.objectExpression(out);
  }
}

/** SVG attributes the browser takes in camel case, as React writes them. */
const SVG_CASED = new Set(['viewBox', 'preserveAspectRatio', 'gradientUnits', 'gradientTransform', 'patternUnits', 'patternContentUnits', 'patternTransform', 'clipPathUnits', 'maskUnits', 'maskContentUnits', 'markerWidth', 'markerHeight', 'markerUnits', 'refX', 'refY', 'stdDeviation', 'pathLength', 'textLength', 'lengthAdjust', 'spreadMethod', 'startOffset', 'filterUnits', 'primitiveUnits', 'baseFrequency', 'numOctaves', 'kernelMatrix', 'tableValues', 'viewTarget']);
