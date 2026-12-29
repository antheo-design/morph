import type { AttributeNode, DirectiveNode } from '@vue/compiler-dom';
import * as t from '@babel/types';
import { neutral } from '../../form/calls.js';
import { allNames, copy, freeNames, freshName } from '../../form/rename.js';
import { unwrap } from '../../form/scope.js';
import type { FormAttr, FormEvent, FormMotion, FormNode } from '../../form/types.js';
import { isHandler, listening, modifiersOf, withBefore } from './events.js';
import { fieldModel } from './models.js';
import { BOOLEAN_ATTRIBUTES, camelize, elementAttribute, eventOfHandlerKey, eventProp } from './names.js';
import { MOTION_BOOLEANS, motionName } from './motion.js';
import { isOpen, OPEN } from './open-props.js';
import { asWritten } from '../../form/live/attribute-values.js';
import { repeatsCorners } from '../../form/live/corners.js';
import { only, parts } from '../../form/live/shapes.js';
import { classOf, styleOf, type Piece } from '../../form/live/style.js';
import { id, isUndefined, keyOf, member, property, propertyName, undefinedValue } from '../../form/live/tree.js';
import { attribute, directive, expressionOf, how, isDirective, textValue, viewOf, type Around, type El, type Owner } from './view.js';

type Prop = AttributeNode | DirectiveNode;
/** Where something given to a tag is written: in a template, or among the props of an `h` call. */
type Written = Prop | t.Node;
/** The directives that stand around an element or name its slot; they are read where that is done (view.ts). */
const STRUCTURE = new Set(['if', 'else-if', 'else', 'for', 'once', 'memo', 'slot', 'cloak']);

/** An object of nothing but names with a text each. */
function textsOf(node: t.Expression): Record<string, string> | null {
  const list = unwrap(node);
  if (!t.isObjectExpression(list)) return null;
  const out: Record<string, string> = {};
  for (const m of list.properties) {
    const key = t.isObjectProperty(m) ? keyOf(m) : null;
    if (key === null || !t.isObjectProperty(m) || !t.isStringLiteral(m.value)) return null;
    out[key] = m.value.value;
  }
  return out;
}

/** What is written on a tag, read into the parts the form has for it. Elements and components share the reading. */
export class Given {
  readonly attrs: FormAttr[] = [];
  readonly events: FormEvent[] = [];
  readonly motion: FormMotion = { props: [] };
  ref: t.Expression | null = null;
  /** `v-html`, `v-text`, `:innerHTML`: what stands in the element in place of its children */
  content: FormNode[] | null = null;
  /** the key of props written as an object */
  key: t.Expression | null = null;
  private readonly classes: { piece: Piece; at: Written }[] = [];
  private readonly styles: { piece: Piece; at: Written }[] = [];
  /** the values of its style that a layout animation is told once more, for the engine under the helper */
  private corrected: t.ObjectProperty | null = null;
  /** Morph's directive that plays the layout animation of this element */
  private laidOut: DirectiveNode | null = null;
  private spreads = 0;
  /** whether a spread stands among what is given, so that the order counts */
  private readonly hasSpread: boolean;
  private readonly el: El | null;

  constructor(
    source: El | t.Expression | null,
    readonly around: Around,
    readonly o: Owner,
    /** `component`: names are React props and not attributes */
    readonly kind: 'element' | 'component' | 'motion',
    /** the name a prop of a component has, whether a bare one means true, and what the component makes of a value */
    private readonly prop: (name: string) => { name: string; bare: t.Expression | true; given?: (value: t.Expression, at: Written) => t.Expression } = (name) => ({ name, bare: true }),
    /** the package a component comes from */
    private readonly from: string | null = null,
  ) {
    this.el = source && typeof source.type === 'number' ? source : null;
    const object = source && typeof source.type === 'string' ? unwrap(source) : null;
    this.hasSpread = this.el
      ? this.el.props.some((p) => isDirective(p) && (p.name === 'bind' || p.name === 'on') && !p.arg)
      : object !== null && (!t.isObjectExpression(object) || object.properties.some((p) => t.isSpreadElement(p)));
    if (this.el) this.tag(this.el);
    else if (source) this.object(source as t.Expression);
  }

  /** What is written on a tag of a template. */
  private tag(el: El): void {
    for (const p of el.props) {
      if (p === attribute(el, 'key') || (isDirective(p) && STRUCTURE.has(p.name))) {
        if (isDirective(p) && p.name === 'cloak') this.o.report.took(p);
        continue;
      }
      if (el.tag === 'component' && p === attribute(el, 'is')) continue;
      if (isDirective(p)) this.directive(p, el);
      else this.plain(p, el);
    }
    this.finish(directive(el, 'show'));
  }

  /** The props an `h` call is given, already in the form's words. Of two that share a name the later one wins, as in any object. */
  private object(props: t.Expression): void {
    const { report } = this.o;
    const node = unwrap(props);
    if (!t.isObjectExpression(node)) {
      if (!t.isNullLiteral(node) && !isUndefined(node)) this.attrs.push({ name: '...', value: props, at: this.at(props) });
      else report.took(props, node);
      return;
    }
    report.took(props, node);
    for (const p of node.properties) {
      const key = t.isSpreadElement(p) ? null : keyOf(p);
      if (t.isSpreadElement(p)) {
        report.took(p);
        const spread = { name: '...', value: p.argument, at: this.at(p) };
        this.attrs.push(spread);
        this.replacedIn(node, p, spread);
      } else if (key === null || !t.isObjectProperty(p) || !t.isExpression(p.value)) {
        report.loseAll('vue-dynamic-attribute', 'The name of this value is worked out while the page runs; the form has attributes by name.', p);
      } else {
        report.took(p, p.key);
        if (key === 'key') this.key = p.value;
        else this.bound(key, p.value, p);
      }
    }
    this.finish(null);
  }

  /** objects whose members have React's names and values */
  private readonly inReact = new WeakSet<t.Node>();

  private at(p: Written): FormAttr['at'] {
    return this.o.report.at(p);
  }

  private plain(p: AttributeNode, el: El): void {
    const { o } = this;
    o.report.took(p);
    const text = p.value?.content;
    if (p.name === 'class') this.classes.push({ piece: text ?? '', at: p });
    else if (p.name === 'style') this.styles.push({ piece: text ?? '', at: p });
    else if (p.name === 'ref') this.ref = o.ref(text ?? '', this.around.inList && isListed(el, o, text ?? ''), p);
    else if (text === undefined) this.attribute(p.name, null, p);
    else this.attribute(p.name, t.stringLiteral(text), p);
  }

  /** One attribute; `null` for a bare one. On an element a bare `aria-hidden` is an empty text, not `true`. */
  private attribute(name: string, value: t.Expression | null, p: Written): void {
    const { o } = this;
    if (this.kind === 'motion') {
      const move = motionName(name);
      if (move) {
        this.motion.props.push({ name: move, value: value ?? (MOTION_BOOLEANS.has(move) ? t.booleanLiteral(true) : t.stringLiteral('')), ...this.after(), at: this.at(p) });
        return;
      }
    }
    if (this.kind === 'component') {
      const prop = this.prop(name);
      this.attrs.push({ name: prop.name, value: value ? (prop.given?.(value, p) ?? value) : prop.bare, at: this.at(p) });
      return;
    }
    const attr = elementAttribute(name);
    const bare = BOOLEAN_ATTRIBUTES.has(attr) ? true : t.stringLiteral('');
    const by = { framework: 'Vue', trust: (message: string): void => o.report.trust('vue-attribute-value', message, p), took: (node: t.Node): void => o.report.took(node) };
    this.attrs.push({ name: attr, value: value ? this.onOff(attr, asWritten(attr, value, o.shapes.of(value, this.around.shapes), by)) : bare, at: this.at(p) });
  }

  /** Vue takes an empty text on an attribute that is on or off as on. */
  private onOff(name: string, value: t.Expression): t.Expression | true {
    if (!BOOLEAN_ATTRIBUTES.has(name)) return value;
    if (t.isStringLiteral(value)) return true;
    const shape = this.o.shapes.of(value, this.around.shapes);
    return only(shape, 'string', 'nothing') ? t.binaryExpression('!=', value, t.nullLiteral()) : value;
  }

  private after(): { after?: number } {
    return this.hasSpread ? { after: this.attrs.length } : {};
  }

  private directive(p: DirectiveNode, el: El): void {
    const { o, around } = this;
    switch (p.name) {
      case 'bind':
        o.report.took(p);
        return this.bind(p);
      case 'on':
        o.report.took(p);
        return this.on(p);
      case 'model': {
        o.report.took(p);
        if (this.kind === 'component') return;
        const model = fieldModel(p, el, around, o);
        if (!model) return;
        this.attrs.push(...model.attrs);
        // what Vue adds for v-model runs before the listeners written on the element
        this.events.unshift(...model.events);
        return;
      }
      case 'html':
      case 'text': {
        o.report.took(p);
        if (this.kind === 'component') return o.report.loseAll('vue-content-on-component', `v-${p.name} on a component replaces what it draws, which the form has no place for.`, p);
        const value = expressionOf(p, around, o);
        if (value) this.content = [p.name === 'html' ? { kind: 'html', value, at: this.at(p) } : textValue(value, around, o, p)];
        return;
      }
      case 'show':
        o.report.took(p);
        if (this.kind === 'component') o.report.loseAll('vue-show-on-component', 'v-show on a component hides the element that component draws, which the form cannot reach from here; put it on an element around it.', p);
        return;
      default:
        return this.custom(p);
    }
  }

  private custom(p: DirectiveNode): void {
    const { o } = this;
    const written = o.markup.written(p);
    if (o.isMotion(p.name) && written?.is === 'expression' && t.isObjectExpression(written.node)) {
      o.report.took(p, written.node);
      for (const m of written.node.properties) {
        const name = t.isObjectProperty(m) ? keyOf(m) : null;
        if (!t.isObjectProperty(m) || !t.isExpression(m.value) || name === null) continue;
        o.report.took(m, m.key);
        if (name === 'layout' || name === 'layoutId') this.laidOut = p;
        if (name === 'corrected') this.corrected = m;
        else this.motion.props.push({ name, value: o.code.rewrite(copy(m.value), how(this.around)), ...this.after(), at: this.at(p) });
      }
      return;
    }
    const field = this.kind === 'element' && !o.markup.argument(p) ? o.ofField(p.name) : null;
    if (field === 'controlled' && !written) {
      o.report.took(p);
      this.attrs.push({ name: '$controlled', value: true, at: this.at(p) });
      return;
    }
    if (field && field !== 'controlled' && written?.is === 'expression') {
      o.report.took(p);
      const value = expressionOf(p, this.around, o);
      if (value) this.attrs.push({ name: field, value, at: this.at(p) });
      return;
    }
    o.report.loseAll('vue-custom-directive', `v-${p.name} is a directive of the project; what it does to the element is code this reader does not follow.`, p);
  }

  private bind(p: DirectiveNode): void {
    const { o, around } = this;
    if (o.markup.argument(p)) return o.report.loseAll('vue-dynamic-attribute', 'The name of this attribute is worked out while the page runs; the form has attributes by name.', p);
    const written = p.arg && 'content' in p.arg && p.arg.content === 'ref' ? o.markup.written(p) : null;
    const filled = written?.is === 'expression' ? o.refIn(written.node, around, p) : null;
    if (filled) return void (this.ref = filled);
    const value = expressionOf(p, around, o);
    if (!value) return;
    if (!p.arg) return this.spread(value, p);
    const name = 'content' in p.arg ? String(p.arg.content) : '';
    this.bound(name, value, p, modifiersOf(p));
  }

  /** `:name="value"`, also when it comes from an object written out. */
  private bound(written: string, value: t.Expression, p: Written, modifiers: string[] = []): void {
    const { o } = this;
    let name = modifiers.includes('camel') ? camelize(written) : written;
    const event = /^on[A-Z]/.test(name) || /^on:/.test(name) ? eventOfHandlerKey(name) : null;
    if (event) return this.listen(event, value, p, []);
    if (name === 'class') return void this.classes.push({ piece: value, at: p });
    if (name === 'style') return void this.styles.push({ piece: value, at: p });
    if (name === 'ref') return void (this.ref = this.around.inList && t.isStringLiteral(value) ? o.ref(value.value, true, p as AttributeNode) : value);
    if (this.kind !== 'component') {
      if (name === 'innerHTML') return void (this.content = [{ kind: 'html', value, at: this.at(p) }]);
      if (name === 'textContent') return void (this.content = [textValue(value, this.around, o, p)]);
      // innerText makes a <br> of every line break, and other properties have no attribute at all
      if (modifiers.includes('prop') || name === 'innerText') {
        const attr = elementAttribute(name);
        if (attr === name && !REFLECTED.has(name)) {
          o.report.loseAll('vue-dom-property', `This sets the property ${name} of the element, which no attribute stands for; set it through a ref.`, p);
          return;
        }
        name = attr;
      }
    }
    this.attribute(name, value, p);
  }

  private spread(value: t.Expression, p: Prop): void {
    const { o } = this;
    for (const helper of ['selectDefault', 'domProps'] as const) {
      const [inner] = o.own.given(value, helper) ?? [];
      if (!inner) continue;
      // what these are given are props in React's names, which is what the form has
      o.own.tookCall(value);
      this.inReact.add(inner);
      return this.spread(inner, p);
    }
    const [given, list] = o.own.given(value, 'radixProps') ?? [];
    const renamed = list ? textsOf(list) : null;
    if (given && list && renamed) {
      o.own.tookCall(value);
      t.traverseFast(list, (n) => o.report.took(n));
      if (!isOpen(given)) this.spreads++;
      this.attrs.push({ name: '...', value: given, renamed, at: this.at(p) });
      return;
    }
    const node = unwrap(value);
    if (t.isObjectExpression(node) && node.properties.every((m) => t.isObjectProperty(m) && keyOf(m) !== null && t.isExpression(m.value))) {
      for (const m of node.properties as t.ObjectProperty[]) {
        o.report.took(m, m.key);
        this.bound(keyOf(m)!, m.value as t.Expression, p);
      }
      o.report.took(node);
      return;
    }
    if (t.isObjectExpression(node) && this.isApart(node)) {
      o.report.took(node);
      for (const m of node.properties) {
        if (t.isSpreadElement(m)) {
          o.report.took(m);
          const [from, inner] = [this.attrs.length, unwrap(m.argument)];
          this.spread(m.argument, p);
          if (!t.isObjectExpression(inner)) this.replacedIn(node, m, this.attrs[from]);
        } else if (t.isObjectProperty(m)) {
          o.report.took(m, m.key);
          this.bound(keyOf(m)!, m.value as t.Expression, p);
        }
      }
      return;
    }
    // props only a package names stand here until the component is read whole (open-props.ts)
    if (!isOpen(node)) this.spreads++;
    this.attrs.push({ name: '...', value, at: this.at(p) });
  }

  /** what stands beside a spread in one object and takes the place of a class, a style or a listener in it */
  private readonly replaced = new Map<FormAttr, ReadonlySet<string>>();

  /** `{ ...$attrs, class: 'mine' }`: in an object the later of two names is the one that counts, and nothing is joined. */
  private replacedIn(object: t.ObjectExpression, spread: t.SpreadElement, attr: FormAttr | undefined): void {
    if (!attr || attr.value === true) return;
    const at = object.properties.indexOf(spread);
    const joined = object.properties.flatMap((m, i) => {
      const key = t.isSpreadElement(m) ? null : keyOf(m);
      const event = key === null ? null : /^on(?:[A-Z]|:)/.test(key) ? eventOfHandlerKey(key) : null;
      const name = event !== null ? eventProp(event) : key === 'class' ? 'className' : key === 'style' ? key : null;
      if (key === null || name === null || !this.mayHold(attr.value as t.Expression, event !== null ? name : key)) return [];
      return [{ key, name, before: i < at }];
    });
    const lost = joined.find((j) => j.before || isOpen(attr.value as t.Expression));
    if (lost) this.o.report.loseAll('vue-bind-over', `${lost.key} stands here beside a spread that may have it too, and only one of the two counts; the form cannot tell which. Name it after the spread, or leave it out of what is spread.`, spread);
    this.replaced.set(attr, new Set(joined.map((j) => j.name)));
  }

  /** Whether what is spread can have a class, a style or a listener by this name. */
  private mayHold(value: t.Expression, name: string): boolean {
    const { o } = this;
    // of what a package names, its events are listeners and nothing is a class or a style
    if (isOpen(value)) return /^on[A-Z]/.test(name) && !t.isIdentifier(unwrap(value), { name: OPEN.props });
    if (this.isAttrs(value)) return o.attrsMayHold(name);
    return parts(o.shapes.of(value, this.around.shapes)).some((p) => p.is !== 'nothing' && (p.is !== 'object' || p.members === null || p.rest !== undefined || p.members.has(name)));
  }

  /**
   * `{ ...forwarded, ...$attrs }`: props and attributes a caller gave. Spreading one after the other is the same as
   * spreading both at once, and each prop known by name can stand on its own; `replacedIn` sees to the names of both.
   */
  private isApart(node: t.ObjectExpression): boolean {
    const spreads: ReadonlySet<string> = new Set([...Object.values(OPEN), ...(this.o.attrsName === null ? [] : [this.o.attrsName])]);
    const keys = new Set<string>();
    const isApart = (o: t.ObjectExpression): boolean =>
      o.properties.every((m) => {
        if (t.isSpreadElement(m)) {
          const inner = unwrap(m.argument);
          return t.isObjectExpression(inner) ? isApart(inner) : t.isIdentifier(inner) && spreads.has(inner.name);
        }
        const key = keyOf(m);
        if (key === null || !t.isObjectProperty(m) || !t.isExpression(m.value) || keys.has(key)) return false;
        keys.add(key);
        return true;
      });
    return isApart(node);
  }

  private on(p: DirectiveNode): void {
    const { o, around } = this;
    if (o.markup.argument(p)) return o.report.loseAll('vue-dynamic-event', 'The name of this event is worked out while the page runs; the form has events by name.', p);
    if (!p.arg) {
      const written = o.markup.written(p);
      const node = written?.is === 'expression' ? unwrap(written.node) : null;
      if (node && t.isIdentifier(node)) {
        const value = o.code.rewrite(copy(node), how(around));
        const shape = o.shapes.of(value, around.shapes);
        if (shape.is === 'object' && shape.members && !shape.rest) {
          for (const event of shape.members.keys()) this.listen(event, member(copy(value), event), p, []);
          return;
        }
      }
      if (!t.isObjectExpression(node) || node.properties.some((m) => t.isSpreadElement(m) || keyOf(m) === null)) {
        return o.report.loseAll('vue-listeners-object', 'v-on is given an object that is not written out, so which events it listens to cannot be told.', p);
      }
      o.report.took(node);
      for (const m of node.properties as (t.ObjectProperty | t.ObjectMethod)[]) {
        const handler = t.isObjectMethod(m) ? t.functionExpression(null, m.params as t.FunctionExpression['params'], m.body, m.generator, m.async) : (m.value as t.Expression);
        o.report.took(m, m.key);
        this.listen(keyOf(m)!, o.code.rewrite(copy(handler), how(around, { unused: true })), p, []);
      }
      return;
    }
    const event = 'content' in p.arg ? String(p.arg.content) : '';
    const written = o.markup.written(p);
    if (this.from === 'reka-ui' && written?.is === 'expression' && o.own.is(written.node, 'focusOnPress')) return o.report.took(written.node);
    if (/^(?:vue:|vnode-?)/.test(event)) return o.report.loseAll('vue-node-hook', `@${event} listens to the life of the element inside Vue; use a ref and an effect.`, p);
    this.listen(event, this.handler(p), p, modifiersOf(p));
  }

  /** The function an event runs: the one that is named, or the statement written in place as a function of the event. */
  private handler(p: DirectiveNode): t.Expression {
    const { o, around } = this;
    const written = o.markup.written(p);
    if (!written || written.is === 'params' || written.is === 'for') return t.arrowFunctionExpression([], t.blockStatement([]));
    if (written.is === 'expression' && isHandler(written.node)) return o.code.rewrite(copy(written.node), how(around, { unused: true }));
    const inner: t.Node[] = written.is === 'expression' ? [written.node] : written.body;
    const event = freshName('event', new Set([...inner.flatMap((n) => [...allNames(n)]), ...o.taken, ...localNames(around)]));
    const locals = new Map([...around.locals, ['$event', { is: 'plain', name: event }] as const]);
    const rewriting = how({ ...around, locals }, { unused: true });
    const body = written.is === 'expression' ? o.code.rewrite(copy(written.node), rewriting) : o.code.rewrite(t.blockStatement(copy(written.body)), rewriting);
    const used = freeNames(body).has(event);
    return t.arrowFunctionExpression(used ? [id(event)] : [], body);
  }

  private listen(event: string, handler: t.Expression, p: Written, modifiers: string[]): void {
    const { o } = this;
    const at = this.at(p);
    if (this.kind === 'motion') {
      const move = motionName(event, true);
      if (move) return void this.motion.props.push({ name: move, value: handler, ...this.after(), at });
    }
    if (this.kind === 'component') {
      handler = withBefore(handler, listening(event, modifiers, true).before, o.taken);
      this.events.push({ name: this.prop(eventProp(event)).name, handler, capture: modifiers.includes('capture'), passive: modifiers.includes('passive'), first: modifiers.includes('once') ? ['once'] : [], ...this.after(), at });
      return;
    }
    const suffix = /^(.+?)((?:Once|Capture|Passive)+)$/.exec(event);
    const name = suffix ? suffix[1]! : event;
    const all = [...modifiers, ...(suffix ? suffix[2]!.split(/(?=[A-Z])/).map((s) => s.toLowerCase()) : [])];
    const heard = listening(name, all);
    this.events.push({ name: heard.event, handler: withBefore(handler, heard.before, o.taken), capture: heard.capture, passive: heard.passive, first: heard.first, ...this.after(), at });
  }

  /** The form has these values once, in the style. */
  private repeatsStyle(layout: DirectiveNode): void {
    const { o, corrected } = this;
    const told = corrected ? o.code.rewrite(copy(corrected.value as t.Expression), how(this.around)) : null;
    if (repeatsCorners(this.styles.map((s) => s.piece), told)) return void (corrected && o.report.leftOut(corrected.value));
    o.report.loseAll('vue-motion-corrected', 'The layout animation is told other corners or shadows than the style of the element has, and the form has one place for them.', corrected ?? layout);
  }

  /** Puts the class and style together, once everything on the tag is known. */
  private finish(show: DirectiveNode | null): void {
    const { o, around } = this;
    const took = (...nodes: t.Node[]): void => o.report.took(...nodes);
    const [firstClass] = this.classes;
    const [firstStyle] = this.styles;
    if (this.laidOut) this.repeatsStyle(this.laidOut);
    const own = {
      class: firstClass !== undefined,
      style: firstStyle !== undefined || show !== null,
    };
    if (firstClass) {
      const value = classOf(this.classes.map((c) => c.piece), o.shapes, around.shapes, took);
      this.put({ name: this.kind === 'component' ? 'className' : 'class', value, at: this.at(firstClass.at) }, firstClass.at);
    }
    let style = firstStyle ? styleOf(this.styles.map((s) => s.piece), { shapes: o.shapes, locals: around.shapes, took, pixels: this.kind === 'motion', own: o.own, framework: 'Vue', trust: (message) => o.report.trust('vue-style-numbers', message, firstStyle.at) }) : null;
    if (show && this.kind !== 'component') {
      const test = expressionOf(show, around, o);
      if (test) style = hidden(style, test, took);
    }
    if (style) this.put({ name: 'style', value: style, at: this.at(firstStyle?.at ?? show!) }, firstStyle?.at ?? show!);
    if (!this.spreads) return;
    for (const a of this.attrs) {
      if (a.name !== '...' || a.value === true || isOpen(a.value)) continue;
      const names = this.events.map((e) => (this.kind === 'component' ? e.name : eventProp(e.name)));
      const over = this.replaced.get(a) ?? new Set();
      const merged = this.merges(a.value, { class: own.class && !over.has('className'), style: own.style && !over.has('style') }, names.filter((n, i) => !over.has(n) || names.indexOf(n) < i));
      // standing after the spread is enough to take the place of something in it; a merge would join the two
      const taken = merged ? [...over] : [];
      if (!merged) for (const name of over) this.behind(a, name === 'className' && this.kind !== 'component' ? 'class' : name);
      const value = taken.length ? t.objectExpression([t.spreadElement(a.value), ...taken.map((name) => property(name === 'className' && !this.isAttrs(a.value as t.Expression) ? 'class' : name, undefinedValue()))]) : a.value;
      a.value = merged ? neutral('merge', value) : value;
    }
  }

  /** Puts an attribute behind a spread it stands before. */
  private behind(spread: FormAttr, name: string): void {
    const from = this.attrs.findIndex((x) => x.name === name);
    const to = this.attrs.indexOf(spread);
    if (from < 0 || from > to) return;
    this.attrs.splice(to, 0, ...this.attrs.splice(from, 1));
  }

  private isAttrs(value: t.Expression): boolean {
    return this.o.attrsName !== null && t.isIdentifier(unwrap(value), { name: this.o.attrsName });
  }

  /**
   * Vue joins class names and styles and runs every listener where `v-bind="object"` meets the element's own. Where they
   * cannot meet, it is a plain spread.
   */
  private merges(value: t.Expression, own: { class: boolean; style: boolean }, events: string[]): boolean {
    if (this.spreads > 1) return true;
    const { o } = this;
    const isAttrs = this.isAttrs(value);
    const plain = isAttrs || this.inReact.has(value);
    const shape = o.shapes.of(value, this.around.shapes);
    const known = parts(shape).every((p) => p.is === 'nothing' || (p.is === 'object' && p.members !== null && !p.rest));
    const mayHold = (name: string): boolean => {
      if (isAttrs) return o.attrsMayHold(name);
      return !known || parts(shape).some((p) => p.is === 'object' && p.members?.has(name));
    };
    if (own.class && mayHold('class')) return true;
    if ((own.style && mayHold('style')) || events.some((e) => mayHold(e))) return true;
    // Vue takes a class as a list or an object of names, a style as text; a plain spread would hand on what is there
    return !plain && this.kind !== 'component' && (mayHold('class') || mayHold('style'));
  }

  /** Puts an attribute where its first piece is written, so its place against a spread is kept. */
  private put(attr: FormAttr, first: Written): void {
    const { line, column } = this.at(first);
    const place = this.attrs.findIndex((a) => a.at.line > line || (a.at.line === line && a.at.column > column));
    if (place < 0) this.attrs.push(attr);
    else {
      this.attrs.splice(place, 0, attr);
      for (const e of [...this.events, ...this.motion.props]) if (e.after !== undefined && e.after > place) e.after++;
    }
  }
}

/** DOM properties written by their own name that an attribute of the same name stands for. */
const REFLECTED = new Set('value checked disabled selected multiple open hidden id title name type href src alt width height max min step pattern placeholder required'.split(' '));

/** `v-show`: the element stays, without a place on the page while the test does not hold. */
function hidden(style: t.Expression | null, test: t.Expression, took: (...nodes: t.Node[]) => void): t.Expression {
  const none = t.stringLiteral('none');
  if (!style || (t.isObjectExpression(style) && style.properties.every((p) => t.isObjectProperty(p) && keyOf(p) !== null))) {
    const members = style ? (style as t.ObjectExpression).properties : [];
    const own = members.find((p): p is t.ObjectProperty => t.isObjectProperty(p) && keyOf(p) === 'display');
    const shown = own ? (own.value as t.Expression) : t.identifier('undefined');
    if (own) took(own, own.key);
    return t.objectExpression([...members.filter((p) => p !== own), t.objectProperty(propertyName('display'), t.conditionalExpression(test, shown, none))]);
  }
  const off = t.objectExpression([t.objectProperty(propertyName('display'), none)]);
  return t.objectExpression([t.spreadElement(style), t.spreadElement(t.conditionalExpression(test, t.objectExpression([]), off))]);
}

function isListed(el: El, o: Owner, name: string): boolean {
  return (o.markup.refs.get(name) ?? []).some((r) => r.node === el && r.inList);
}

function localNames(around: Around): string[] {
  return [...around.locals.values()].flatMap((m) => ('name' in m ? [m.name] : []));
}

/** An element, or one an animation library draws (`<motion.div>`, a `div` with the layout helper). */
export function elementNode(el: El, tag: string, motion: boolean, around: Around, o: Owner): FormNode {
  const given = new Given(el, around, o, motion ? 'motion' : 'element');
  const children = given.content ?? viewOf(el.children, around, o);
  if (given.content) el.children.forEach((c) => o.report.took(c));
  return {
    kind: 'element',
    tag,
    attrs: given.attrs,
    events: given.events,
    ref: given.ref,
    motion: motion || given.motion.props.length ? given.motion : null,
    children,
    at: o.report.at(el),
  };
}

