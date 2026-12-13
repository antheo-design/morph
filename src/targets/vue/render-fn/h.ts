import * as t from '@babel/types';
import { generate } from '../../../analyzer/parse.js';
import { domAttributeName, domEventName, isDomEventProp } from '../../../ir/dom.js';
import { isStringy, isUnitless, numericLiteral, reactStyleValue, styleKey } from '../../../ir/style.js';
import { domElementType } from '../../shared/handles.js';
import { eventTypeFor } from '../../shared/react-types.js';
import { MOTION_RENAME, MOTION_UNSUPPORTED } from '../motion.js';
import { vueDomEvent } from '../events.js';

/**
 * React markup written as Vue render-function code: every JSX element or fragment inside a piece of script (an
 * expression or statements) becomes an `h()` call, and the code around it stays as it is, so markup is an ordinary
 * value (a VNode) that conditions, loops, helpers and early returns pass around as React passes elements.
 *
 * The writer works on code the caller has already rewritten for the setup script (refs read through `.value`); it
 * only replaces markup. Where markup has no exact `h()` form it reports a located error through `ctx.refuse` and the
 * whole conversion returns null, so the caller keeps its refusal.
 */
export interface HContext {
  /** what a name bound in the component is: an element ref object, or anything else (null) */
  refKind(name: string): 'dom' | null;
  /** whether a JSX member tag's object is Framer Motion's `motion` */
  isMotion(name: string): boolean;
  /** whether a name holds a Framer motion value (`useMotionValue`): motion-v applies it in a style, px included */
  isMotionValue(name: string): boolean;
  /**
   * why a tag has no render-function form here, or null: a Radix part (reka-ui's components are written for
   * templates), a component of the file written in place (no binding to pass to `h()`)
   */
  tagProblem(tag: string): string | null;
  /**
   * how a component of this conversion renders a prop that is given markup: as a named slot (`slots.icon`), or as a
   * value it reads (refused); null when the component is not of this conversion (the markup is passed as a value)
   */
  markupProp(component: string, prop: string): 'slot' | 'value' | null;
  /** whether a tag is a UI SDK part this conversion keeps (`MenuParts.Item`): its `render` is a slot (ir/ui-sdk) */
  uiSdkPart?(tag: string): boolean;
  /** an import the output needs (`h`, `Fragment`, `isVNode`, `cloneVNode` from vue, `motion` from motion-v) */
  use(source: 'vue' | 'motion-v', name: string): void;
  /** a run-time helper of the script, written once when used */
  helper(name: 'toPx' | 'toStyle' | 'slotChildren' | 'markupChild'): void;
  /**
   * whether a value rendered as a child may hold markup held as a value (a functional component in Vue, which `h()`
   * children would print as text), as React's types say for the source expression
   */
  markupChild(e: t.Expression): boolean;
  /** which of React's element functions an expression names (`Children`, `React.Children`, `isValidElement`, `cloneElement`) */
  reactApi(e: t.Expression): 'Children' | 'isValidElement' | 'cloneElement' | null;
  /** the nodes the component's children render (`slots.default?.()`) when `e` reads the component's children; else null */
  childrenNodes(e: t.Expression): t.Expression | null;
  /** a known difference from React the output keeps (a warning) */
  warn(code: string, message: string, line?: number): void;
  /** markup with no exact form: a located error */
  refuse(code: string, message: string, line?: number): void;
}

class Refused extends Error {}

/** `node` (an expression or a statement) with each piece of markup in it written with `h()`; null when refused. */
export function writeMarkup<T extends t.Node>(node: T, ctx: HContext): T | null {
  const writer = new HWriter(ctx);
  try {
    return writer.walk(t.cloneNode(node, true));
  } catch (error) {
    if (error instanceof Refused) return null;
    throw error;
  }
}

/** SVG attributes the browser takes in camel case, as React writes them. */
const SVG_CASED = new Set(['viewBox', 'preserveAspectRatio', 'gradientUnits', 'gradientTransform', 'patternUnits', 'patternContentUnits', 'patternTransform', 'clipPathUnits', 'maskUnits', 'maskContentUnits', 'markerWidth', 'markerHeight', 'markerUnits', 'refX', 'refY', 'stdDeviation', 'pathLength', 'textLength', 'lengthAdjust', 'spreadMethod', 'startOffset', 'filterUnits', 'primitiveUnits', 'baseFrequency', 'numOctaves', 'kernelMatrix', 'tableValues', 'viewTarget']);

function key(name: string): t.Identifier | t.StringLiteral {
  return /^[A-Za-z_$][\w$]*$/.test(name) ? t.identifier(name) : t.stringLiteral(name);
}

class HWriter {
  constructor(private readonly ctx: HContext) {}

  private refuse(code: string, message: string, at: t.Node): never {
    this.ctx.refuse(code, message, at.loc?.start.line);
    throw new Refused(message);
  }

  /** Replaces markup anywhere under `node`, bottom-up. */
  walk<T extends t.Node>(node: T): T {
    for (const field of t.VISITOR_KEYS[node.type] ?? []) {
      const child: unknown = Reflect.get(node, field);
      if (Array.isArray(child)) {
        child.forEach((c: unknown, i) => {
          if (t.isNode(c)) child[i] = this.replace(c);
        });
      } else if (t.isNode(child)) Reflect.set(node, field, this.replace(child));
    }
    return node;
  }

  private replace(n: t.Node): t.Node {
    if (t.isJSXElement(n) || t.isJSXFragment(n)) return this.markup(n);
    if (t.isCallExpression(n)) return this.reactCall(n) ?? this.walk(n);
    return this.walk(n);
  }

  /** An expression with its markup written, itself included. */
  private expression(e: t.Expression): t.Expression {
    if (t.isCallExpression(e)) return this.reactCall(e) ?? this.walk(e);
    return t.isJSXElement(e) || t.isJSXFragment(e) ? this.markup(e) : this.walk(e);
  }

  /**
   * React's element functions on VNodes. `Children.toArray / count / map / forEach` read the component's children
   * through `slotChildren` (a `v-for` list flattened into its items, a `v-if` placeholder as the empty node React counts
   * and skips); `isValidElement` is `isVNode`; `cloneElement(el, props)` is `cloneVNode(el, props)` where Vue's merge
   * equals React's replacement: props with no class, style, handler or ref (Vue joins those, React replaces them), the
   * element's own props spread into it left out (React's no-op). Anything else is refused. Null: not such a call.
   */
  private reactCall(call: t.CallExpression): t.Expression | null {
    const callee = call.callee;
    if (!t.isExpression(callee)) return null;
    const args = call.arguments;
    if (t.isMemberExpression(callee) && !callee.computed && t.isIdentifier(callee.property) && this.ctx.reactApi(callee.object) === 'Children') {
      const method = callee.property.name;
      const first = args[0];
      const nodes = first && t.isExpression(first) ? this.ctx.childrenNodes(first) : null;
      if (!nodes) return this.refuse('react-runtime', `Children.${method} reads something other than this component's children; Vue has no React elements to read there.`, call);
      if (!['toArray', 'count', 'map', 'forEach'].includes(method)) return this.refuse('react-runtime', `Children.${method} has no exact Vue form here.`, call);
      this.ctx.helper('slotChildren');
      const list = t.callExpression(t.identifier('slotChildren'), [nodes]);
      if (method === 'count') return t.memberExpression(list, t.identifier('length'));
      if (method === 'toArray') return t.callExpression(t.memberExpression(list, t.identifier('filter')), [t.arrowFunctionExpression([t.identifier('child')], t.binaryExpression('!==', t.identifier('child'), t.nullLiteral()))]);
      const fn = args[1];
      if (!fn || !t.isExpression(fn) || args.length > 2) return this.refuse('react-runtime', `Children.${method} with a this-argument has no exact Vue form here.`, call);
      // the child is a VNode (or null for an empty node) here, not the ReactNode React's types gave the parameter
      const child = (t.isArrowFunctionExpression(fn) || t.isFunctionExpression(fn)) && t.isIdentifier(fn.params[0]) ? fn.params[0] : null;
      if (child) child.typeAnnotation = null;
      return t.callExpression(t.memberExpression(list, t.identifier(method)), [this.expression(fn)]);
    }
    const api = this.ctx.reactApi(callee);
    if (api === 'isValidElement') {
      const [value] = args;
      if (args.length !== 1 || !value || !t.isExpression(value)) return this.refuse('react-runtime', 'isValidElement with other than one argument has no Vue form here.', call);
      this.ctx.use('vue', 'isVNode');
      return t.callExpression(t.identifier('isVNode'), [this.expression(value)]);
    }
    if (api === 'cloneElement') {
      const [element, props] = args;
      if (!element || !t.isExpression(element) || args.length > 2) return this.refuse('react-runtime', 'cloneElement with new children has no exact Vue form here (cloneVNode keeps the children).', call);
      const out: t.ObjectProperty[] = [];
      if (props && !t.isObjectExpression(props)) return this.refuse('react-runtime', "cloneElement's props are not written out: Vue's cloneVNode joins class, style and handlers where React replaces them, so each key must be known.", call);
      for (const p of props && t.isObjectExpression(props) ? props.properties : []) {
        // `{ ...child.props, x }`: the element's own props over themselves, which changes nothing in React
        if (t.isSpreadElement(p) && t.isMemberExpression(p.argument) && t.isIdentifier(p.argument.property, { name: 'props' }) && t.isIdentifier(p.argument.object) && t.isIdentifier(element, { name: p.argument.object.name })) continue;
        const name = t.isObjectProperty(p) && !p.computed ? (t.isIdentifier(p.key) ? p.key.name : t.isStringLiteral(p.key) ? p.key.value : null) : null;
        if (!t.isObjectProperty(p) || name === null || !t.isExpression(p.value)) return this.refuse('react-runtime', "cloneElement's props hold a spread or a computed key: Vue's cloneVNode joins class, style and handlers where React replaces them, so each key must be known.", call);
        if (name === 'className' || name === 'class' || name === 'style' || name === 'ref' || /^on[A-Z]/.test(name)) return this.refuse('react-runtime', `cloneElement sets ${name}: Vue's cloneVNode joins it with the element's own where React replaces it.`, call);
        out.push(t.objectProperty(key(name), this.expression(p.value), false, t.isIdentifier(p.value, { name })));
      }
      this.ctx.use('vue', 'cloneVNode');
      return t.callExpression(t.identifier('cloneVNode'), [this.expression(element), ...(out.length ? [t.objectExpression(out)] : [])]);
    }
    return null;
  }

  private h(args: t.Expression[]): t.CallExpression {
    this.ctx.use('vue', 'h');
    return t.callExpression(t.identifier('h'), args);
  }

  /** One element or fragment as a VNode. */
  markup(e: t.JSXElement | t.JSXFragment): t.Expression {
    const kids = this.children(e);
    if (t.isJSXFragment(e)) {
      this.ctx.use('vue', 'Fragment');
      return this.h([t.identifier('Fragment'), t.nullLiteral(), t.arrayExpression(kids)]);
    }
    const open = e.openingElement;
    const name = open.name;
    if (t.isJSXNamespacedName(name)) this.refuse('jsx-in-script', `<${name.namespace.name}:${name.name.name}> has no render-function form here.`, e);
    // `<Fragment key={k}>`, `<React.Fragment key={k}>`: a keyed fragment
    const tagText = t.isJSXIdentifier(name) ? name.name : `${memberText(name)}`;
    if (tagText === 'Fragment' || tagText === 'React.Fragment') {
      this.ctx.use('vue', 'Fragment');
      const props = this.componentProps(open.attributes, tagText);
      return this.h([t.identifier('Fragment'), props.properties.length ? props : t.nullLiteral(), t.arrayExpression(kids)]);
    }
    // a context's provider or consumer: Vue provides a value in a component's setup (provide/inject), so the context
    // object is no component h() can render
    if (/\.(Provider|Consumer)$/.test(tagText)) this.refuse('jsx-in-script', `<${tagText}> is a React context's ${tagText.endsWith('Provider') ? 'provider' : 'consumer'}; Vue provides values with provide() in a component's setup, so a render function has no form for it.`, e);
    const problem = /^[a-z]/.test(tagText) && !tagText.includes('.') ? null : this.ctx.tagProblem(tagText);
    if (problem) this.refuse('jsx-in-script', `<${tagText}> ${problem}; a render function holding it is not converted.`, e);
    if (t.isJSXMemberExpression(name)) {
      const object = name.object;
      if (t.isJSXIdentifier(object) && this.ctx.isMotion(object.name)) return this.motion(name.property.name, open.attributes, kids, e);
      // `<Icons.Close>`: a component held in an object
      const type = memberExpression(name);
      return this.component(type, tagText, open.attributes, kids);
    }
    if (/^[a-z]/.test(name.name) && !name.name.includes('-')) return this.element(name.name, open.attributes, kids, e);
    return this.component(t.identifier(name.name), name.name, open.attributes, kids);
  }

  /** JSX children as h() children, with React's whitespace rules (t.react.buildChildren). */
  private children(e: t.JSXElement | t.JSXFragment): t.Expression[] {
    const out: t.Expression[] = [];
    for (const c of t.react.buildChildren(e)) {
      if (t.isJSXSpreadChild(c)) this.refuse('jsx-in-script', 'A spread child ({...items}) has no render-function form here.', c);
      else if (t.isJSXElement(c) || t.isJSXFragment(c)) out.push(this.markup(c));
      else if (t.isStringLiteral(c)) out.push(c);
      // a value: Vue renders null, undefined and booleans as nothing and numbers as text, as React does; one that may
      // hold markup held as a value (a functional component) is rendered as that component (markupChild)
      else if (this.ctx.markupChild(c)) {
        this.ctx.helper('markupChild');
        out.push(t.callExpression(t.identifier('markupChild'), [this.expression(c)]));
      } else out.push(this.expression(c));
    }
    return out;
  }

  /** A value of an attribute: JSX inside it written with h(). */
  private value(a: t.JSXAttribute): t.Expression {
    const v = a.value;
    if (v === null || v === undefined) return t.booleanLiteral(true);
    if (t.isStringLiteral(v)) return v;
    if (t.isJSXElement(v) || t.isJSXFragment(v)) return this.markup(v);
    if (t.isJSXExpressionContainer(v) && t.isExpression(v.expression)) return this.expression(v.expression);
    return this.refuse('jsx-in-script', 'An empty attribute value ({}) has no render-function form here.', a);
  }

  private element(tag: string, attrs: (t.JSXAttribute | t.JSXSpreadAttribute)[], kids: t.Expression[], at: t.Node): t.CallExpression {
    const props: (t.ObjectProperty | t.SpreadElement)[] = [];
    for (const a of attrs) {
      if (t.isJSXSpreadAttribute(a)) {
        props.push(t.spreadElement(this.expression(a.argument)));
        continue;
      }
      if (!t.isJSXIdentifier(a.name)) this.refuse('jsx-in-script', `The attribute ${a.name.namespace.name}:${a.name.name.name} has no render-function form here.`, a);
      const react = a.name.name;
      if (react === 'children') this.refuse('jsx-in-script', `children passed as an attribute of <${tag}> has no render-function form here.`, a);
      if (react === 'suppressHydrationWarning' || react === 'suppressContentEditableWarning') continue;
      if (react === 'key') {
        props.push(t.objectProperty(t.identifier('key'), this.value(a)));
        continue;
      }
      if (react === 'ref') {
        props.push(t.objectProperty(t.identifier('ref'), this.ref(this.value(a), tag, a)));
        continue;
      }
      if (react === 'style') {
        props.push(t.objectProperty(t.identifier('style'), this.style(this.value(a))));
        continue;
      }
      if (react === 'dangerouslySetInnerHTML') {
        const v = this.value(a);
        const html = t.isObjectExpression(v) ? v.properties.find((p): p is t.ObjectProperty => t.isObjectProperty(p) && t.isIdentifier(p.key, { name: '__html' })) : undefined;
        const inner = html && t.isExpression(html.value) ? html.value : t.memberExpression(v, t.identifier('__html'));
        this.ctx.warn('inner-html', `<${tag}> sets its markup from a string (innerHTML): review where the string comes from.`, a.loc?.start.line);
        props.push(t.objectProperty(t.identifier('innerHTML'), inner));
        continue;
      }
      if (/^on[A-Z]/.test(react)) {
        props.push(t.objectProperty(t.identifier(this.eventKey(react, tag, attrs, a)), this.value(a)));
        continue;
      }
      const name = domAttributeName(react);
      // a name React passes on as written is lower case (`role`, `aria-hidden`), or SVG's own (`viewBox`)
      if (name === react && /[A-Z]/.test(react) && !SVG_CASED.has(react)) this.refuse('jsx-in-script', `<${tag}> sets ${react}, an attribute whose browser name is not known here.`, a);
      props.push(t.objectProperty(key(name), this.value(a)));
    }
    // a controlled field: React puts its value back after every change event, so a handler that refuses a change leaves
    // the field as it was; Vue sets the value only when it renders, which a refused change does not cause
    const named = (n: string): boolean => attrs.some((a) => t.isJSXAttribute(a) && t.isJSXIdentifier(a.name, { name: n }));
    if ((tag === 'input' || tag === 'textarea' || tag === 'select') && (named('value') || named('checked')) && (named('onChange') || named('onInput'))) {
      this.ctx.warn('controlled-input', `<${tag}> is controlled (value and a change handler) in a render function: when the handler does not take a change (sets no state, or the same value), React puts the old value back at once, while Vue leaves what was typed until the component next renders.`, at.loc?.start.line);
    }
    const args: t.Expression[] = [t.stringLiteral(tag)];
    if (props.length || kids.length) args.push(props.length ? t.objectExpression(props) : t.nullLiteral());
    if (kids.length) args.push(t.arrayExpression(kids));
    return this.h(args);
  }

  /**
   * The Vue prop that listens to a React DOM handler: Vue binds `onXyz` to the event `xyz` (camel case is hyphenated, so
   * the event is written in lower case after `on`), and reads the `Capture` and `Passive` suffixes as listener options.
   * React's onFocus and onBlur bubble (React listens to focusin and focusout), and React listens to wheel and touch
   * events passively.
   */
  private eventKey(react: string, tag: string, attrs: (t.JSXAttribute | t.JSXSpreadAttribute)[], at: t.Node): string {
    const capture = react.endsWith('Capture') && react !== 'onGotPointerCapture' && react !== 'onLostPointerCapture';
    const base = capture ? react.slice(0, -'Capture'.length) : react;
    if (!isDomEventProp(base) && base !== 'onDoubleClick') this.refuse('jsx-in-script', `<${tag}> listens to ${react}, which is not a DOM event the browser fires.`, at);
    const { event, passive } = vueDomEvent(domEventName(base, tag, attrs));
    return `on${event.charAt(0).toUpperCase()}${event.slice(1)}${passive ? 'Passive' : ''}${capture ? 'Capture' : ''}`;
  }

  /** React's style rule: a number gets px unless unitless or zero; Vue appends nothing. */
  private style(given: t.Expression): t.Expression {
    // a type assertion (`{ '--wi': wi } as CSSProperties`) changes nothing at run time: the object is the style
    let v = given;
    while (t.isTSAsExpression(v) || t.isTSSatisfiesExpression(v) || t.isParenthesizedExpression(v)) v = v.expression;
    if (t.isStringLiteral(v)) return v;
    if (t.isObjectExpression(v) && v.properties.every((p) => t.isObjectProperty(p) && styleKey(p) !== null)) {
      const out: t.ObjectProperty[] = [];
      for (const p of v.properties as t.ObjectProperty[]) {
        const name = styleKey(p) ?? '';
        const value = p.value;
        if (!t.isExpression(value)) return this.refuse('jsx-in-script', `The style ${name} has no render-function form here.`, p);
        const n = numericLiteral(value);
        let written: t.Expression = value;
        if (n !== null) {
          const r = reactStyleValue(name, n);
          written = typeof r === 'string' ? t.stringLiteral(r) : value;
        } else if (!isUnitless(name) && !isStringy(value) && !(t.isIdentifier(value) && this.ctx.isMotionValue(value.name))) {
          this.ctx.helper('toPx');
          written = t.callExpression(t.identifier('toPx'), [value]);
        }
        out.push(t.objectProperty(key(name), written, false, t.isIdentifier(written) && written.name === name));
      }
      return t.objectExpression(out);
    }
    this.ctx.helper('toStyle');
    return t.callExpression(t.identifier('toStyle'), [v]);
  }

  /**
   * A ref: an element ref object is passed as it is (Vue fills `.value` with the element and empties it on unmount);
   * a callback gets the element typed as React typed it (Vue's ref callback is typed for any element or instance).
   */
  private ref(v: t.Expression, tag: string, at: t.Node): t.Expression {
    if (t.isIdentifier(v) && this.ctx.refKind(v.name) === 'dom') return v;
    const typed = (name: string): t.TSAsExpression => t.tsAsExpression(t.identifier(name), t.tsUnionType([domElementType(tag), t.tsNullKeyword()]));
    // an inline callback (`(el) => { if (el) map.set(k, el); }`): its element is a const of the body, typed once, so
    // its tests narrow it as they did in React
    const param = (t.isArrowFunctionExpression(v) || t.isFunctionExpression(v)) && v.params.length === 1 && t.isIdentifier(v.params[0]) ? v.params[0].name : null;
    if (param !== null && (t.isArrowFunctionExpression(v) || t.isFunctionExpression(v)) && !v.async && !v.generator) {
      const words = new Set<string>();
      t.traverseFast(v.body, (n) => void (t.isIdentifier(n) && words.add(n.name)));
      let raw = 'node';
      for (let i = 2; words.has(raw) || raw === param; i++) raw = `node${i}`;
      const own = t.variableDeclaration('const', [t.variableDeclarator(t.identifier(param), typed(raw))]);
      const body = t.isBlockStatement(v.body) ? v.body.body : [t.expressionStatement(v.body)];
      return t.arrowFunctionExpression([t.identifier(raw)], t.blockStatement([own, ...body]));
    }
    // a callback held in a name (`ref={take}`): called with the element React promised it
    if (t.isIdentifier(v) || t.isMemberExpression(v)) return t.arrowFunctionExpression([t.identifier('el')], t.callExpression(v, [typed('el')]));
    return this.refuse('jsx-in-script', `The ref of <${tag}> is neither an element ref nor a callback; it has no render-function form here.`, at);
  }

  /** `motion.div`: motion-v's component of the same tag, with Framer's props under motion-v's names. */
  private motion(tag: string, attrs: (t.JSXAttribute | t.JSXSpreadAttribute)[], kids: t.Expression[], at: t.Node): t.Expression {
    this.ctx.use('motion-v', 'motion');
    const dom = this.element(tag, attrs.filter((a) => !(t.isJSXAttribute(a) && t.isJSXIdentifier(a.name) && isMotionProp(a.name.name))), [], at);
    const props: (t.ObjectProperty | t.SpreadElement)[] = [];
    const domProps = dom.arguments[1];
    if (t.isObjectExpression(domProps)) {
      for (const p of domProps.properties) {
        if (t.isObjectMethod(p)) continue;
        // motion-v's element is a component: its template ref is the component, the element is `$el`
        if (t.isObjectProperty(p) && t.isIdentifier(p.key, { name: 'ref' })) this.refuse('jsx-in-script', `A ref on <motion.${tag}> in a render function reaches motion-v's component, not the element; not converted.`, at);
        props.push(p);
      }
    }
    for (const a of attrs) {
      if (!t.isJSXAttribute(a) || !t.isJSXIdentifier(a.name) || !isMotionProp(a.name.name)) continue;
      const raw = a.name.name;
      if (MOTION_UNSUPPORTED.has(raw)) {
        this.ctx.warn('motion-prop', `motion-v has no ${raw}; it is dropped.`, a.loc?.start.line);
        continue;
      }
      props.push(t.objectProperty(key(MOTION_RENAME[raw] ?? raw), this.value(a)));
    }
    const args: t.Expression[] = [t.memberExpression(t.identifier('motion'), t.identifier(tag))];
    if (props.length || kids.length) args.push(props.length ? t.objectExpression(props) : t.nullLiteral());
    if (kids.length) args.push(slotsOf(kids));
    return this.h(args);
  }

  /** A component's props as React passes them: names as written (`className` is Vue's `class`), markup as slots or values. */
  private componentProps(attrs: (t.JSXAttribute | t.JSXSpreadAttribute)[], tag: string, slots?: t.ObjectProperty[]): t.ObjectExpression {
    const props: (t.ObjectProperty | t.SpreadElement)[] = [];
    for (const a of attrs) {
      if (t.isJSXSpreadAttribute(a)) {
        props.push(t.spreadElement(this.expression(a.argument)));
        continue;
      }
      if (!t.isJSXIdentifier(a.name)) this.refuse('jsx-in-script', `The attribute ${a.name.namespace.name}:${a.name.name.name} has no render-function form here.`, a);
      const react = a.name.name;
      if (react === 'children') this.refuse('jsx-in-script', `children passed as an attribute of <${tag}> has no render-function form here.`, a);
      if (react === 'ref') this.refuse('jsx-in-script', `A ref passed to <${tag}> in a render function reaches the Vue component, not what React's forwardRef hands back; not converted.`, a);
      const raw = a.value;
      const markup = t.isJSXExpressionContainer(raw) && t.isExpression(raw.expression) ? holdsMarkup(raw.expression) : t.isJSXElement(raw) || t.isJSXFragment(raw);
      if (markup && slots) {
        const how = this.ctx.markupProp(tag, react);
        const written = t.isJSXExpressionContainer(raw) && t.isExpression(raw.expression) ? raw.expression : raw;
        // the receiver renders the prop as a slot: markup written as it is fills the slot; markup given only sometimes
        // (`ink ? <Art/> : undefined`) or a render function would fill it always, or with Vue's slot props in place of
        // React's arguments
        if (how === 'slot' && (t.isJSXElement(written) || t.isJSXFragment(written))) {
          slots.push(t.objectProperty(key(react), t.arrowFunctionExpression([], this.value(a))));
          continue;
        }
        if (how === 'slot') this.refuse('slot-prop', `"${react}" on <${tag}> passes markup that is not always there or is a render function, and <${tag}> renders "${react}" as a slot: a slot function has no exact form for it here.`, a);
        if (how === 'value') this.refuse('slot-prop', `"${react}" on <${tag}> passes markup, and <${tag}> reads "${react}" as a value, which Vue's converted <${tag}> does not render as markup.`, a);
      }
      props.push(t.objectProperty(key(react === 'className' ? 'class' : react), this.value(a)));
    }
    return t.objectExpression(props);
  }

  /**
   * A UI SDK part's `render={<button …/>}` (ir/ui-sdk) as the part's `render` slot, as a template writes it
   * (targets/vue/ui-sdk): Vue's `createParts` renders that slot with the part's props, which the element takes. React
   * merges them with `mergeProps(partProps, elementProps)`: the element's handlers run first, its other attributes win,
   * classes and styles join; Vue's `mergeProps` gives the same with the element's listeners before the part's props and
   * its other attributes after them. Passed as a prop (`h(Part, { render: h('button') })`) the part would ignore it and
   * render nothing of the element.
   */
  private partRender(a: t.JSXAttribute, tag: string): t.ObjectProperty {
    const raw = a.value;
    const written = t.isJSXExpressionContainer(raw) ? raw.expression : raw;
    if (!t.isJSXElement(written) || !t.isJSXIdentifier(written.openingElement.name) || !/^[a-z]/.test(written.openingElement.name.name)) {
      return this.refuse('ui-sdk', `render on <${tag}> is ${t.isArrowFunctionExpression(written) || t.isFunctionExpression(written) ? 'a function' : 'not one element of the page'}: a render function writes a part's render slot only from one element (render={<button …/>}).`, a);
    }
    const vnode = this.markup(written);
    if (!t.isCallExpression(vnode)) return this.refuse('ui-sdk', `render on <${tag}> has no render-function form here.`, a);
    const own = vnode.arguments[1];
    const partProps = t.identifier('partProps');
    if (own && t.isObjectExpression(own) && own.properties.every((p): p is t.ObjectProperty => t.isObjectProperty(p))) {
      const listens = (p: t.ObjectProperty): boolean => (t.isIdentifier(p.key) || t.isStringLiteral(p.key)) && /^on[A-Z]/.test(t.isIdentifier(p.key) ? p.key.name : p.key.value);
      const listeners = own.properties.filter(listens);
      // inside mergeProps a handler has no contextual type: its untyped event parameter takes the DOM event React's prop gives
      for (const p of listeners) {
        const fn = p.value;
        const first = (t.isArrowFunctionExpression(fn) || t.isFunctionExpression(fn)) ? fn.params[0] : undefined;
        if (t.isIdentifier(first) && !first.typeAnnotation) first.typeAnnotation = t.tsTypeAnnotation(t.tsTypeReference(t.identifier(eventTypeFor(t.isIdentifier(p.key) ? p.key.name : t.isStringLiteral(p.key) ? p.key.value : ''))));
      }
      const rest = own.properties.filter((p) => !listens(p));
      this.ctx.use('vue', 'mergeProps');
      vnode.arguments[1] = t.callExpression(t.identifier('mergeProps'), [t.objectExpression(listeners), partProps, t.objectExpression(rest)]);
    } else if (own === undefined || t.isNullLiteral(own)) {
      vnode.arguments[1] = partProps;
    } else return this.refuse('ui-sdk', `render on <${tag}> spreads values onto its element: a render function has no exact merge for them with the part's props here.`, a);
    const param = Object.assign(t.objectPattern([t.objectProperty(t.identifier('props'), partProps)]), {
      typeAnnotation: t.tsTypeAnnotation(t.tsTypeLiteral([t.tsPropertySignature(t.identifier('props'), t.tsTypeAnnotation(t.tsTypeReference(t.identifier('Record'), t.tsTypeParameterInstantiation([t.tsStringKeyword(), t.tsUnknownKeyword()]))))])),
    });
    return t.objectProperty(t.identifier('render'), t.arrowFunctionExpression([param], vnode));
  }

  private component(type: t.Expression, tag: string, attrs: (t.JSXAttribute | t.JSXSpreadAttribute)[], kids: t.Expression[]): t.Expression {
    const named: t.ObjectProperty[] = [];
    if (this.ctx.uiSdkPart?.(tag)) {
      const render = attrs.find((a): a is t.JSXAttribute => t.isJSXAttribute(a) && t.isJSXIdentifier(a.name, { name: 'render' }));
      if (render) {
        named.push(this.partRender(render, tag));
        attrs = attrs.filter((a) => a !== render);
      }
    }
    const props = this.componentProps(attrs, tag, named);
    const args: t.Expression[] = [type];
    const slots = kids.length ? [t.objectProperty(t.identifier('default'), t.arrowFunctionExpression([], t.arrayExpression(kids))), ...named] : named;
    if (props.properties.length || slots.length) args.push(props.properties.length ? props : t.nullLiteral());
    if (slots.length) args.push(t.objectExpression(slots));
    return this.h(args);
  }
}

/** A component's children as its default slot, called when it renders. */
function slotsOf(kids: t.Expression[]): t.ObjectExpression {
  return t.objectExpression([t.objectProperty(t.identifier('default'), t.arrowFunctionExpression([], t.arrayExpression(kids)))]);
}

/** Framer Motion's own element props (the rest are the element's). */
const MOTION_PROPS = /^(initial|animate|exit|variants|transition|custom|inherit|layout|layoutId|layoutDependency|layoutScroll|layoutRoot|drag|dragConstraints|dragElastic|dragMomentum|dragTransition|dragSnapToOrigin|dragListener|dragControls|dragPropagation|dragDirectionLock|whileHover|whileTap|whileFocus|whileDrag|whileInView|viewport|transformTemplate|onUpdate|onAnimationStart|onAnimationComplete|onHoverStart|onHoverEnd|onTap|onTapStart|onTapCancel|onPan|onPanStart|onPanEnd|onDrag|onDragStart|onDragEnd|onViewportEnter|onViewportLeave|onLayoutAnimationStart|onLayoutAnimationComplete)$/;

function isMotionProp(name: string): boolean {
  return MOTION_PROPS.test(name);
}

function holdsMarkup(e: t.Node): boolean {
  let found = false;
  t.traverseFast(e, (n) => {
    if (t.isJSXElement(n) || t.isJSXFragment(n)) found = true;
  });
  return found;
}

function memberText(n: t.JSXMemberExpression): string {
  const object = t.isJSXIdentifier(n.object) ? n.object.name : memberText(n.object);
  return `${object}.${n.property.name}`;
}

function memberExpression(n: t.JSXMemberExpression): t.MemberExpression {
  const object = t.isJSXIdentifier(n.object) ? t.identifier(n.object.name) : memberExpression(n.object);
  return t.memberExpression(object, t.identifier(n.property.name));
}

/**
 * Render-function code as source, each statement on one line, for the formatter to lay out: `h()` props objects then
 * stay on one line wherever they fit (`{ key: item.id }`), as a Vue engineer writes them.
 */
export function printRenderCode(stmts: t.Statement[]): string {
  return stmts.map((s) => generate(s, { jsescOption: { minimal: true, quotes: 'single' }, concise: true }).code).join('\n');
}
