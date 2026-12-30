import { TmplAstBoundAttribute, TmplAstBoundEvent, TmplAstElement, TmplAstTextAttribute } from '@angular/compiler';
import * as t from '@babel/types';
import { asWritten } from '../../form/live/attribute-values.js';
import { BOOLEAN_ATTRIBUTES, elementAttribute } from '../../form/live/attributes.js';
import { neutral } from '../../form/calls.js';
import { parts, present, type Shape } from '../../form/live/shapes.js';
import { repeatsCorners } from '../../form/live/corners.js';
import { classOf, styleOf, type Piece } from '../../form/live/style.js';
import { id, isCall, isFunc, isMember, keyOf, memberKey, propertyName, standsAt } from '../../form/live/tree.js';
import { camelize } from '../../form/live/attributes.js';
import { asWrite } from '../../form/names.js';
import { copy, substitute } from '../../form/rename.js';
import { sameCode } from '../../form/same.js';
import { unwrap } from '../../form/scope.js';
import type { FormAttr, FormEvent, FormMotion, FormNode } from '../../form/types.js';
import { quasi } from './expressions.js';
import { BINDING, EVENT, spanOf, type Given, type NgNode } from './nodes.js';
import type { Match } from './project.js';
import type { Around, View } from './view.js';

/** What stands on a tag, in the order it is written. Angular's parser has one list for each kind. */
export function givenOn(n: TmplAstElement): Given[] {
  return [...n.attributes, ...n.inputs, ...n.outputs].sort((a, b) => spanOf(a).start - spanOf(b).start);
}

/** Where Angular's parser leaves room in the name of a bound custom property for the name of an app (`--%NS%gap`). The file says `--gap`. */
const NAMESPACE = /^--%NS%/;

/**
 * What Angular writes for an attribute of an element HTML has no name for (`<ui-row>`): the value as text, or nothing for
 * null and undefined. React writes nothing after `=` for `true` there, so the text is said here.
 */
export function asText(value: t.Expression, view: View, around: Around): t.Expression {
  const kinds = parts(view.shape(value, around));
  if (kinds.every((p) => p.is === 'string' || p.is === 'number' || p.is === 'nothing')) return value;
  const text = t.templateLiteral([quasi('', false), quasi('', true)], [copy(value)]);
  return kinds.some((p) => p.is === 'nothing' || p.is === 'unknown') ? t.conditionalExpression(t.binaryExpression('==', value, t.nullLiteral()), id('undefined'), text) : text;
}

/**
 * What is written on an element, read into the parts the form has for it. A binding in square brackets sets a property of
 * the element and one with `attr.` an attribute; both have the attribute's name in the form. Classes and styles from
 * everywhere are joined.
 */
export class Tag {
  readonly attrs: FormAttr[] = [];
  readonly events: FormEvent[] = [];
  readonly motion: FormMotion = { props: [] };
  /** what AnimatePresence is given on a container */
  readonly presence: FormAttr[] = [];
  ref: t.Expression | null = null;
  protected readonly classes: { piece: Piece; at: Given }[] = [];
  protected readonly styles: { piece: Piece; at: Given }[] = [];
  private readonly spreads: { value: t.Expression; at: Given }[] = [];

  constructor(
    readonly el: TmplAstElement,
    readonly matches: readonly Match[],
    readonly around: Around,
    readonly view: View,
    readonly kind: 'element' | 'container' | 'icon',
  ) {
    for (const m of matches) {
      if (m.is === 'package') view.report.loseAll('angular-directive', `${m.name} of ${m.from} is on this element, and this reader has no reading for it.`, el);
      else if (m.is === 'class' && !m.own) view.report.loseAll('angular-directive', `The directive ${m.local} of the project runs with this element, which the form has no word for.`, el);
    }
    const given = givenOn(el);
    for (const g of given) this.read(g);
    this.references();
    this.finish();
  }

  /** Whether one of Morph's own directives stands on the tag. */
  protected has(own: string): boolean {
    return this.matches.some((m) => m.is === 'class' && m.own === own);
  }

  protected at(node: NgNode): FormAttr['at'] {
    return this.view.at(node);
  }

  /** the attributes put so far, by name: whether each is bound */
  private readonly bound = new Map<string, boolean>();

  /** A bound attribute replaces the one written out, wherever the two stand: the binding is set after the element is made. */
  protected put(name: string, value: t.Expression | true, at: Given): void {
    const isBound = at instanceof TmplAstBoundAttribute;
    const before = this.bound.get(name);
    if (before && isBound) return this.lose('angular-bound-twice', `${name} is bound twice on this element, as a property and as an attribute, and which one is seen changes with their values.`, at);
    if (before !== undefined && before !== isBound) {
      this.view.report.trust('angular-replaced-attribute', `${name} is written out and bound on this element. The binding is set after it, so only that one is in the form.`, at);
      if (before) return;
      this.attrs.splice(this.attrs.findIndex((a) => a.name === name), 1);
    }
    this.bound.set(name, isBound);
    this.attrs.push({ name, value, at: this.at(at) });
  }

  protected lose(code: string, message: string, at: Given): void {
    this.view.report.loseAll(code, message, at);
  }

  private read(a: Given): void {
    this.view.report.took(a);
    if (a instanceof TmplAstTextAttribute) this.text(a);
    else if (a instanceof TmplAstBoundAttribute) this.binding(a);
    else this.listener(a);
  }

  private text(a: TmplAstTextAttribute): void {
    const { name, value } = a;
    if (name === 'controlled' && this.has('controlled')) {
      this.view.own('controlled', 'controlled', a);
      return this.put('$controlled', true, a);
    }
    if (name === 'motionPresence' && this.has('motion')) return this.view.own('motion', 'motionPresence', a);
    if (this.kind === 'container') return this.lose('angular-container', `${name} on <ng-container> stands on nothing of the page.`, a);
    if (this.kind === 'icon' && this.isIcon(name)) return;
    if (name === 'class') return void this.classes.push({ piece: value, at: a });
    if (name === 'style') return void this.styles.push({ piece: value, at: a });
    if (name === 'ngNonBindable' || name.startsWith('i18n')) return this.lose('angular-attribute', `${name} tells the compiler something this reader has no reading for.`, a);
    const attribute = this.named(name.replace(/^:\w+:/, (x) => (x === ':xlink:' ? 'xlink:' : '')));
    this.put(attribute, BOOLEAN_ATTRIBUTES.has(attribute.toLowerCase()) ? true : t.stringLiteral(value), a);
  }

  /** `lucideX`: what makes the element an icon. */
  protected isIcon(name: string): boolean {
    return this.view.matches(this.el).some((m) => m.is === 'icon') && /^lucide[A-Z0-9]/.test(name);
  }

  /** The name an attribute has in the form. */
  protected named(name: string): string {
    return name;
  }

  private binding(a: TmplAstBoundAttribute): void {
    const { view, around, kind } = this;
    const { name, type } = a;
    const own = /^motion(?:Layout|Drag)?$/.test(name) ? (name === 'motion' ? 'motion' : name === 'motionLayout' ? 'motion-layout' : 'motion-drag') : null;
    if (type === BINDING.property) {
      if (own && this.has(own)) return this.animation(a, own);
      if (name === 'motionPresence' && this.has('motion')) return this.presenceOf(a);
      if (name === 'spreadProps' && this.has('spread')) {
        view.own('spread', name, a);
        return void this.spreads.push({ value: view.value(a.value, around), at: a });
      }
      if (name === 'bindRef' && this.has('bind-ref')) {
        view.own('bind-ref', name, a);
        return this.fill(this.refOf(a), a);
      }
    }
    if (kind === 'container') return this.lose('angular-container', `${name} on <ng-container> stands on nothing of the page.`, a);
    if (kind === 'icon' && name === 'lucideIcon' && type === BINDING.property) return;
    switch (type) {
      case BINDING.class:
        this.classes.push({ piece: t.objectExpression([t.objectProperty(t.stringLiteral(name), this.valueOf(a))]), at: a });
        return;
      case BINDING.style:
        return this.style(a);
      case BINDING.attribute:
        return this.attribute(a);
      case BINDING.property:
        return this.property(a);
      default:
        return this.lose('angular-binding', `The binding of ${name} has no reading here.`, a);
    }
  }

  /** The value of a binding; text with values in it (`title="Hello {{ name }}"`) is one text. */
  protected valueOf(a: TmplAstBoundAttribute): t.Expression {
    const { view, around } = this;
    const pieces = view.o.template.code.pieces(a.value);
    if (!pieces) return view.value(a.value, around);
    const values = pieces.values.map((v) => {
      const value = view.value(v, around);
      const shape = view.shape(value, around);
      return parts(shape).some((p) => p.is === 'nothing' || p.is === 'unknown') ? t.logicalExpression('??', value, t.stringLiteral('')) : value;
    });
    return t.templateLiteral(pieces.strings.map((s, i) => quasi(s, i === pieces.strings.length - 1)), values);
  }

  /** `[style.width.px]="width()"`: nothing for null and undefined. */
  private style(a: TmplAstBoundAttribute): void {
    const { view, around } = this;
    let value = this.valueOf(a);
    if (a.unit) {
      const text = t.templateLiteral([quasi('', false), quasi(a.unit, true)], [copy(value)]);
      const missing = parts(view.shape(value, around)).some((p) => p.is === 'nothing' || p.is === 'unknown');
      value = missing ? t.conditionalExpression(t.binaryExpression('==', value, t.nullLiteral()), id('undefined'), text) : text;
    }
    this.styles.push({ piece: t.objectExpression([t.objectProperty(propertyName(a.name.startsWith('--') ? a.name.replace(NAMESPACE, '--') : camelize(a.name)), value)]), at: a });
  }

  /** `[attr.disabled]="x"`: the attribute is there for every value but null and undefined, whatever it says. */
  private attribute(a: TmplAstBoundAttribute): void {
    const { view, around } = this;
    const name = this.named(a.name.replace(/^:xlink:/, 'xlink:'));
    const value = this.valueOf(a);
    if (a.name === 'class') return void this.classes.push({ piece: value, at: a });
    if (a.name === 'style') return this.lose('angular-style-attribute', 'The attribute style is written as a whole here, over every other style of the element.', a);
    if (!BOOLEAN_ATTRIBUTES.has(name.toLowerCase())) return this.put(name, this.el.name.includes('-') ? asText(value, view, around) : this.written(name, value, a), a);
    const canBeFalse = parts(view.shape(value, around)).some((p) => p.is !== 'nothing' && p.is !== 'string' && !(p.is === 'boolean' && isTrue(value)));
    this.put(name, canBeFalse ? t.binaryExpression('!=', value, t.nullLiteral()) : value, a);
  }

  /** `[attr.target]="away() && '_blank'"` is the word `false` while that is off; the form, as React, would leave it out. */
  private written(name: string, value: t.Expression, a: TmplAstBoundAttribute): t.Expression {
    const { report } = this.view;
    return this.kind === 'element' ? asWritten(name, value, this.view.shape(value, this.around), { framework: 'Angular', trust: (message) => report.trust('angular-attribute-value', message, a), took: (node) => report.took(node) }) : value;
  }

  /** `[value]="draft()"`: a property of the element, which shows as the attribute the form has for it. */
  private property(a: TmplAstBoundAttribute): void {
    const { view, around } = this;
    if (a.name === 'class' || a.name === 'className') return void this.classes.push({ piece: this.valueOf(a), at: a });
    if (a.name === 'style') return void this.styles.push({ piece: this.valueOf(a), at: a });
    if (/^(?:inner|outer)HTML$/i.test(a.name)) return this.lose('angular-inner-html', 'Angular takes out of this text what could do harm before it shows it, and the form shows a text of markup as it is.', a);
    if (/^default(?:Value|Checked)$/.test(a.name) && this.has('default-value')) {
      view.own('default-value', a.name, a);
      return this.put(a.name, this.valueOf(a), a);
    }
    const name = this.named(elementAttribute(a.name));
    if (NO_ATTRIBUTE.has(a.name) || (this.kind === 'element' && /[A-Z]/.test(name))) return this.lose('angular-dom-property', `${a.name} is a property of the element that no attribute stands for.`, a);
    const value = this.valueOf(a);
    const isOnOff = BOOLEAN_ATTRIBUTES.has(name.toLowerCase());
    if (this.kind === 'element' && !isOnOff && !(this.has('controlled') && (name === 'value' || name === 'checked'))) {
      // a property of text or a number takes \`undefined\` as a word
      const kinds = parts(view.shape(value, around));
      if (kinds.some((p) => p.is === 'nothing')) return this.lose('angular-property-missing', `${a.name} is set as a property here, and without a value it would show the word undefined or null; use attr.${name}.`, a);
      if (kinds.some((p) => p.is === 'unknown')) view.report.trust('angular-property-value', `What ${a.name} is given here is taken to be there: as a property it would show the word undefined.`, a);
    }
    this.put(name, isOnOff ? value : this.written(name, value, a), a);
  }

  // Listeners.

  protected listener(a: TmplAstBoundEvent): void {
    if (a.type !== EVENT.regular) return this.lose('angular-two-way', `[(${a.name.replace(/Change$/, '')})] has no reading on this element.`, a);
    if (this.kind === 'container') return this.lose('angular-container', 'A listener on <ng-container> stands on nothing of the page.', a);
    if (a.target) return this.lose('angular-global-listener', `This listens to the ${a.target} from an element; do that in the class.`, a);
    const [event, ...keys] = a.name.split('.');
    const only = keys.length ? oneKey(event!, keys) : null;
    if (keys.length && !only) return this.lose('angular-key-event', `${a.name} is no key this reader knows; ask event.key in the function.`, a);
    this.events.push({ name: event!, handler: handlerOf(a, this.around, this.view, true, only), capture: false, passive: false, first: [], at: this.at(a) });
  }

  // Elements.

  /** `#panel`: what a query of the class finds. */
  private references(): void {
    for (const r of this.el.references) {
      this.view.report.took(r);
      const name = r.value ? undefined : this.view.o.refs.get(r.name);
      if (name === undefined) this.view.report.loseAll('angular-reference', `#${r.name} is asked for by no query of the class this reader knows.`, r);
      else if (this.around.inList) this.view.report.loseAll('angular-reference-list', `#${r.name} stands in a list, where the query gives the first of several elements.`, r);
      else this.fill(id(name), r);
    }
  }

  /** What `[bindRef]` is given: a function that only keeps the element is the ref itself, and one a method makes for a row stands here. */
  private refOf(a: TmplAstBoundAttribute): t.Expression {
    const { view, around } = this;
    const code = view.o.template.code.expression(a.value);
    const node = code && unwrap(code);
    const kept = t.isIdentifier(node) && !around.locals.has(node.name) ? view.o.keepers.get(node.name) : undefined;
    if (kept !== undefined) {
      view.report.took(code, node);
      return id(kept);
    }
    const maker = t.isCallExpression(node) && t.isIdentifier(node.callee) && !around.locals.has(node.callee.name) ? view.o.makers.get(node.callee.name) : undefined;
    if (!maker || !t.isCallExpression(node) || node.arguments.length !== maker.params.length) return view.value(a.value, around);
    const args = node.arguments.map((x) => view.rewrite(copy(x as t.Expression), around));
    view.report.took(code, node, node.callee, ...node.arguments.filter((x) => t.isIdentifier(x)));
    return maker.params.reduce<t.Expression>((fn, p, i) => substitute(fn, p, args[i]!), copy(maker.fn));
  }

  protected fill(ref: t.Expression, at: NgNode): void {
    const { view } = this;
    if (!this.ref) return void (this.ref = ref);
    // two names for one ref: a query of the class, and the field the ref fills
    if (t.isIdentifier(ref) && t.isIdentifier(this.ref, { name: ref.name })) return;
    // two things ask for the element, and both get it: one function that hands it to each
    const node = view.local('node', this.around);
    const steps = [this.ref, ref].map((r) => handTo(r, node, view));
    if (steps.some((s) => s === null)) return view.report.loseAll('angular-two-refs', 'Two things ask for this element in ways that cannot be written as one ref.', at);
    this.ref = t.arrowFunctionExpression([id(node)], t.blockStatement(steps as t.Statement[]));
  }

  // Morph's own animation directives.

  private animation(a: TmplAstBoundAttribute, own: 'motion' | 'motion-layout' | 'motion-drag'): void {
    const { view } = this;
    view.own(own, a.name, a);
    const object = this.objectOf(a);
    if (!object) return;
    this.told.set(own, object.properties.some((p) => t.isObjectProperty(p) && keyOf(p) === 'transition'));
    for (const p of object.properties) {
      const name = t.isObjectProperty(p) ? keyOf(p) : null;
      if (!t.isObjectProperty(p) || name === null) return this.lose('angular-motion-props', `${a.name} is given something that is not written out here, so which animation it plays cannot be told.`, a);
      view.report.took(p, p.key);
      if (name === 'values') {
        this.lose('angular-motion-values', 'Values that move by themselves are bound to the style here, which this reader has no reading for.', a);
        continue;
      }
      if (name === 'corrected') {
        this.corrected = p;
        continue;
      }
      const twin = this.motion.props.find((m) => m.name === name);
      if (!twin) this.motion.props.push({ name, value: p.value as t.Expression, at: this.at(a) });
      else if (sameCode(p.value as t.Expression, twin.value)) view.report.leftOut(p.value);
      else this.lose('angular-motion-transition', `Two directives on this element are given another ${name} each, and an element of Framer Motion has one.`, a);
    }
  }

  /** the directives on this element, and whether each is told a transition */
  private readonly told = new Map<'motion' | 'motion-layout' | 'motion-drag', boolean>();

  /** Framer Motion has one transition for the values of an element and for its layout, so one directive cannot go without. */
  private oneTransition(): void {
    const [values, layout] = [this.told.get('motion'), this.told.get('motion-layout')];
    if (values === undefined || layout === undefined || values === layout) return;
    this.lose('angular-motion-transition', 'One of the two directives on this element is given a transition and the other one is not, and an element of Framer Motion has one for both.', spreadsOrFirst(this.el));
  }

  /** values of the style that are said again for the layout animation */
  private corrected: t.ObjectProperty | null = null;

  /** The form has these values once, in the style. */
  private repeatsStyle(at: Given): void {
    const { corrected, view } = this;
    if (corrected) view.report.leftOut(corrected.value);
    if (repeatsCorners(this.styles.map((s) => s.piece), (corrected?.value as t.Expression | undefined) ?? null)) return;
    this.lose('angular-motion-corrected', 'The layout animation is told other corners or shadows than the style of the element has, and the form has one place for them.', at);
  }

  private presenceOf(a: TmplAstBoundAttribute): void {
    const { view } = this;
    view.own('motion', 'motionPresence', a);
    const object = this.objectOf(a);
    for (const p of object?.properties ?? []) {
      const name = t.isObjectProperty(p) ? keyOf(p) : null;
      if (!t.isObjectProperty(p) || name === null) return this.lose('angular-motion-props', 'motionPresence is given something that is not written out here.', a);
      view.report.took(p, p.key);
      this.presence.push({ name, value: p.value as t.Expression, at: this.at(a) });
    }
  }

  /** The object an animation is given, in the form's words: written in the template, or in a member only the template reads. */
  private objectOf(a: TmplAstBoundAttribute): t.ObjectExpression | null {
    const { view, around } = this;
    const code = view.o.template.code.expression(a.value);
    const node = code && unwrap(code);
    if (code && t.isObjectExpression(node)) {
      view.report.took(code, node);
      return view.rewrite(copy(node), around);
    }
    const name = t.isIdentifier(node) ? node.name : t.isCallExpression(node) && t.isIdentifier(node.callee) ? node.callee.name : null;
    const known = name !== null && !around.locals.has(name) ? view.o.objects.get(name) : undefined;
    if (!known) {
      this.lose('angular-motion-props', `${a.name} is given something that is not written out here, so which animation it plays cannot be told.`, a);
      return null;
    }
    view.report.leftOut(code);
    known.took();
    return view.code.rewrite(copy(known.object), { world: 'script' });
  }

  // Together.

  /** Puts the classes and styles together, and the spread at the end: its directive runs when everything else is in place. */
  private finish(): void {
    const { view, around } = this;
    const { site } = view.o;
    const took = (...nodes: t.Node[]): void => view.report.took(...nodes);
    const [firstClass] = this.classes;
    const [firstStyle] = this.styles;
    this.oneTransition();
    if (this.told.has('motion-layout')) this.repeatsStyle(firstStyle?.at ?? spreadsOrFirst(this.el));
    if (firstClass) this.place(this.named('class'), classOf(this.classes.map((c) => c.piece), site.shapes, around.shapes, took), firstClass.at);
    if (firstStyle) {
      const value = styleOf(this.styles.map((s) => s.piece), {
        shapes: site.shapes,
        locals: around.shapes,
        took,
        pixels: false,
        own: { given: (node, name) => site.own.given(node, name), tookCall: (node) => site.own.tookCall(node) },
        framework: 'Angular',
        trust: (message) => view.report.trust('angular-style-numbers', message, firstStyle.at),
      });
      this.place(this.named('style'), value, firstStyle.at);
    }
    for (const s of this.spreads) this.attrs.push({ name: '...', value: neutral('merge', s.value), at: this.at(s.at) });
  }

  /** Puts an attribute where its first piece is written. */
  private place(name: string, value: t.Expression, first: Given): void {
    const { line, column } = this.at(first);
    const before = this.attrs.findIndex((a) => a.at.line > line || (a.at.line === line && a.at.column > column));
    const attr = { name, value, at: this.at(first) };
    if (before < 0) this.attrs.push(attr);
    else this.attrs.splice(before, 0, attr);
  }
}

const spreadsOrFirst = (el: TmplAstElement): Given => givenOn(el)[0]!;

/** Properties of an element that say what it does now, and are no attribute of it. */
const NO_ATTRIBUTE = new Set(['indeterminate', 'textContent', 'innerText', 'scrollTop', 'scrollLeft', 'currentTime', 'volume', 'playbackRate', 'srcObject', 'selectedIndex', 'valueAsNumber', 'valueAsDate']);

const isTrue = (node: t.Expression): boolean => t.isBooleanLiteral(node, { value: true });

/** `(node) => …`: gives the element to a function or puts it in a box. */
function handTo(ref: t.Expression, node: string, view: View): t.Statement | null {
  const kind = t.isIdentifier(ref) ? view.o.site.table.kinds.get(ref.name) : null;
  if (kind === 'element' || kind === 'box') return t.expressionStatement(t.assignmentExpression('=', t.memberExpression(copy(ref), id('current')), id(node)));
  if (kind === 'function' || isFunc(unwrap(ref))) return t.expressionStatement(t.callExpression(copy(ref), [id(node)]));
  return null;
}

/**
 * The function a listener is: its steps with `$event` as what they are given. Angular keeps the page from doing what it
 * does by itself when the last step gives `false`, so a step that can do that is reported. `dom`: an event of the page.
 * `only`: what has to be so of the event for the function to run at all.
 */
export function handlerOf(a: TmplAstBoundEvent, around: Around, view: View, dom: boolean, only: OneKey | null = null): t.Expression {
  const { report } = view;
  const steps = view.o.template.code.statements(a.handler);
  if (!steps) {
    report.loseAll('angular-listener-code', 'What this listener does has no reading here.', a);
    return id('undefined');
  }
  let asks = false;
  for (const s of steps) t.traverseFast(s, (n) => void (t.isIdentifier(n, { name: '$event' }) && (asks = true)));
  const last = steps.at(-1);
  // the last step can give `false`, on an event that can be kept from doing what it does
  const stops = dom && last !== undefined && !isTold(last) && !NEVER_STOPPED.has(a.name) && givesFalse(copy(last), a, around, view);
  asks ||= stops || only !== null;
  const given = asks ? view.local(dom ? 'event' : 'value', around) : null;
  const shapes = new Map(around.shapes);
  if (given && !dom) shapes.set(given, { is: 'unknown' });
  const inner: Around = given ? { ...around, shapes, locals: new Map(around.locals).set('$event', { is: 'plain', name: given }) } : around;
  const made = steps.map((s): t.Statement => {
    const value = view.rewrite(copy(s), inner, true);
    if (!stops || s !== last) return standsAt(t.expressionStatement(value), s);
    const stop = t.expressionStatement(t.callExpression(t.memberExpression(id(given!), id('preventDefault')), []));
    return standsAt(t.ifStatement(t.binaryExpression('===', value, t.booleanLiteral(false)), stop), s);
  });
  return t.arrowFunctionExpression(given ? [id(given)] : [], t.blockStatement(only ? [t.ifStatement(only(given!), t.blockStatement(made))] : made));
}

type OneKey = (event: string) => t.Expression;

/** The keys whose name is more than a letter, by the way Angular writes them. */
const KEYS = new Map(
  ['Enter', 'Escape', 'Tab', 'Backspace', 'Delete', 'Insert', 'Home', 'End', 'PageUp', 'PageDown', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Shift', 'Control', 'Alt', 'Meta', 'CapsLock', ...Array.from({ length: 12 }, (_, i) => `F${i + 1}`)].map((key) => [key.toLowerCase(), key]),
).set('esc', 'Escape').set('space', ' ').set('dot', '.');
const HELD = new Map([['alt', 'altKey'], ['control', 'ctrlKey'], ['meta', 'metaKey'], ['shift', 'shiftKey']]);

/** `keydown.control.enter`: that key, with those held and no other, as KeyEventsPlugin of Angular asks. */
function oneKey(event: string, names: readonly string[]): OneKey | null {
  if (event !== 'keydown' && event !== 'keyup') return null;
  const held = names.slice(0, -1).map((name) => name.toLowerCase());
  const name = names.at(-1)!.toLowerCase();
  const key = KEYS.get(name) ?? (/^[^\s.]$/u.test(name) ? name : null);
  if (key === null || held.some((one, i) => !HELD.has(one) || held.indexOf(one) !== i)) return null;
  return (given) => {
    const of = (member: string): t.Expression => t.memberExpression(id(given), id(member));
    // a letter is the same key with and without the shift that makes it a capital, and the shift is asked for by itself
    const pressed = /^\p{L}$/u.test(key) ? t.callExpression(t.memberExpression(of('key'), id('toLowerCase')), []) : of('key');
    const others = [...HELD].filter(([one]) => one !== name).map(([one, member]) => (held.includes(one) ? of(member) : t.unaryExpression('!', of(member))));
    return others.reduce<t.Expression>((left, right) => t.logicalExpression('&&', left, right), t.binaryExpression('===', pressed, t.stringLiteral(key)));
  };
}

/** `x.set(…)`, `x.update(…)`, `x.emit(…)`, `event.stopPropagation()`: nothing comes back. */
function isTold(step: t.Expression): boolean {
  const n = unwrap(step);
  const callee = isCall(n) ? unwrap(n.callee as t.Expression) : null;
  return isMember(callee) && /^(?:set|update|emit|focus|blur|click|select|preventDefault|stopPropagation|stopImmediatePropagation)$/.test(memberKey(callee) ?? '');
}

/** Events the browser lets nobody stop, so that `false` changes nothing there (UI Events and HTML: `cancelable` is false). */
const NEVER_STOPPED = new Set(
  'mouseenter mouseleave pointerenter pointerleave gotpointercapture lostpointercapture focus blur focusin focusout input change select scroll scrollend load error abort resize toggle close animationstart animationend animationiteration animationcancel transitionrun transitionstart transitionend transitioncancel play pause ended timeupdate volumechange canplay'.split(' '),
);

/** Whether the last step of a listener can give `false`. One whose result nothing tells is taken not to. */
function givesFalse(step: t.Expression, a: TmplAstBoundEvent, around: Around, view: View): boolean {
  const locals = new Map(around.locals).set('$event', { is: 'plain', name: '$event' });
  // looked at on a copy: the step itself is rewritten where it stands
  const value = view.rewrite(step, { ...around, locals }, true);
  if (asWrite(value) || t.isAssignmentExpression(value)) return false;
  const shape: Shape = view.shape(value, around);
  const kinds = parts(present(shape));
  if (kinds.some((k) => k.is === 'boolean')) return true;
  if (kinds.some((k) => k.is === 'unknown')) view.report.trust('angular-listener-result', 'What this listener does last is taken to give anything but false, with which Angular would keep the page from doing what it does by itself.', a);
  return false;
}

/** The class of an element that puts space or a line between its children (`space-y-2`, `md:divide-x`), wherever its classes name it. */
function spacingOf(n: TmplAstElement): string | null {
  const texts = [
    ...n.attributes.filter((a) => a.name === 'class').map((a) => a.value),
    ...n.inputs.filter((a) => a.name === 'class' || a.name === 'className').map((a) => a.sourceSpan.toString()),
  ];
  return /(?:^|[\s'"`])(?:[\w-]+:)*-?((?:space|divide)-[xy](?:-[\w./[\]-]+)?)(?=$|[\s'"`])/.exec(texts.join(' '))?.[1] ?? null;
}

/** An element, with what is in it. `isHost`: the one around a component, whose name is the component's own. */
export function elementNode(n: TmplAstElement, matches: readonly Match[], around: Around, view: View, isHost = false): FormNode[] {
  const [, space, local] = /^:(\w+):(.+)$/.exec(n.name) ?? [null, null, n.name];
  if (!space && !isHost && n.name.includes('-')) {
    view.report.loseAll('angular-unknown-tag', `<${n.name}> is no element of the page, and none of the classes the component imports.`, n);
    return [];
  }
  const tag = new Tag(n, matches, around, view, 'element');
  let children = view.nodes(n.children, { ...around, spaces: spacingOf(n) });
  if (n.name === 'textarea' && children.length) {
    const [only, more] = children;
    if (only?.kind === 'text' && !more) {
      tag.attrs.push({ name: 'value', value: t.stringLiteral(only.value), at: only.at });
      view.report.took(...(n.children as NgNode[]));
    } else view.report.loseAll('angular-textarea', 'What a <textarea> holds is worked out here between its tags; bind its value.', n);
    children = [];
  }
  return [{ kind: 'element', tag: local!, attrs: tag.attrs, events: tag.events, ref: tag.ref, motion: tag.motion.props.length ? tag.motion : null, children, at: view.at(n) }];
}
