import type { AST } from 'svelte/compiler';
import * as t from '@babel/types';
import { asWritten } from '../../form/live/attribute-values.js';
import { BOOLEAN_ATTRIBUTES } from '../../form/live/attributes.js';
import { only, parts } from '../../form/live/shapes.js';
import { classOf, declarations, styleOf, type Piece } from '../../form/live/style.js';
import { id, isFunc, keyOf, propertyName, type Func } from '../../form/live/tree.js';
import { copy } from '../../form/rename.js';
import { codeKey } from '../../form/same.js';
import { inScope, namesOf, unwrap } from '../../form/scope.js';
import type { FormAttr, FormEvent, FormMotion, FormNode } from '../../form/types.js';
import { walkCode } from '../../form/walk.js';
import { action, played } from './actions.js';
import { bound, elementRef } from './bindings.js';
import { eventOf, isDelegated, isPassive, publicEvent } from './events.js';
import { STANDS_FOR } from './own-helpers.js';
import { readsState } from './live.js';
import { publicName } from './names.js';
import type { Code, SvelteNode, Tag } from './nodes.js';
import { OwnMotion } from './own-motion.js';
import type { ValuePart } from './parse.js';
import { runsAtOnce } from './uses.js';
import type { Around, View } from './view.js';
import { lineBreaks } from './whitespace.js';

type Given = Tag['attributes'][number];

/** What is written on a tag, read into the parts the form has for it. Elements and components share the reading. */
export class Written {
  readonly attrs: FormAttr[] = [];
  readonly events: FormEvent[] = [];
  readonly motion: FormMotion = { props: [] };
  /** what Morph's motion helpers are told on this tag */
  readonly own = new OwnMotion(this);
  ref: t.Expression | null = null;
  /** the snippets a component is given by name: `row={row}` */
  readonly slots: Extract<FormNode, { kind: 'component' }>['slots'] = [];
  private readonly classes: { piece: Piece; at: Given }[] = [];
  private readonly styles: { piece: Piece; at: Given }[] = [];
  private readonly hasSpread: boolean;

  constructor(
    readonly el: Tag,
    readonly around: Around,
    readonly view: View,
    readonly kind: 'element' | 'component',
    /** things another part reads: the name of a slot, `this` */
    leave: ReadonlySet<Given> = new Set(),
  ) {
    this.hasSpread = el.attributes.some((a) => a.type === 'SpreadAttribute');
    // the element comes first: what else is written on the tag may need it
    const isThis = (a: Given): boolean => a.type === 'BindDirective' && a.name === 'this';
    for (const a of el.attributes) if (!leave.has(a) && isThis(a)) this.read(a);
    for (const a of el.attributes) if (!leave.has(a) && !isThis(a)) this.read(a);
    this.finish();
  }

  private at(node: Given): FormAttr['at'] {
    return this.view.at(node as SvelteNode);
  }

  after(): { after?: number } {
    return this.hasSpread ? { after: this.attrs.length } : {};
  }

  /** the listeners written as attributes that Svelte keeps at the root of the page, where they run after the element's own */
  private readonly delegated = new Set<FormEvent>();

  /** The listener of a binding, which Svelte puts on the element itself: before those of the page's root, wherever they are written. */
  listenFirst(event: FormEvent): void {
    const later = this.events.findIndex((e) => e.name === event.name && this.delegated.has(e));
    this.events.splice(later < 0 ? this.events.length : later, 0, event);
  }

  put(name: string, value: t.Expression | true, at: Given): void {
    this.attrs.push({ name, value, at: this.at(at) });
  }

  private lose(code: string, message: string, at: Given): void {
    this.view.report.loseAll(code, message, at as SvelteNode);
  }

  private read(a: Given): void {
    const { view, around } = this;
    view.report.took(a as SvelteNode);
    switch (a.type) {
      case 'Attribute':
        return this.attribute(a);
      case 'SpreadAttribute':
        return this.spread(a);
      case 'ClassDirective': {
        const name = t.stringLiteral(a.name);
        this.classes.push({ piece: t.objectExpression([t.objectProperty(name, view.value(a.expression, around))]), at: a });
        return;
      }
      case 'StyleDirective': {
        if (a.modifiers.length) return this.lose('svelte-style-important', 'A style with |important wins over the style sheet, which a style in the form cannot say; put it in a class.', a);
        const value = a.value === true ? view.rewrite(id(a.name), around) : this.valueOf(a.value);
        this.styles.push({ piece: t.objectExpression([t.objectProperty(propertyName(a.name), value)]), at: a });
        return;
      }
      case 'OnDirective':
        return this.on(a);
      case 'BindDirective':
        if (a.name === 'this') this.fill(elementRef(a, this));
        else bound(a, this);
        return;
      case 'UseDirective':
        return action(a, this);
      case 'TransitionDirective':
        return played(a, this);
      case 'AnimateDirective':
        return this.lose('svelte-animate', 'animate: moves the rows of a list to their new places, for which the form has no words here.', a);
      case 'AttachTag':
        return this.attach(a);
      case 'LetDirective':
        return this.lose('svelte-let', 'let: takes what a component gives to its slot, and this is no content of a component.', a);
      default:
        return;
    }
  }

  fill(ref: t.Expression | null): void {
    if (!ref) return;
    if (this.ref) return this.view.report.loseAll('svelte-two-refs', 'Two things ask for this element, and the form has one ref on it.', this.el as SvelteNode);
    this.ref = ref;
  }

  /** The element ref on this element: the one that is there, or a new one. Null, and said, where it is kept another way. */
  element(): string | null {
    const { site } = this.view.o;
    if (!this.ref) {
      const name = site.table.claim(`${this.el.name.replace(/\W/g, '')}Element`, 'element');
      site.steps.push({ kind: 'element', name, type: null, at: this.view.at(this.el as SvelteNode) });
      this.ref = id(name);
      return name;
    }
    if (t.isIdentifier(this.ref) && site.table.kinds.get(this.ref.name) === 'element') return this.ref.name;
    this.view.report.loseAll('svelte-element-kept', 'The element is kept here in a way that the form cannot hand to the code that needs it.', this.el as SvelteNode);
    return null;
  }

  // Attributes.

  private attribute(a: AST.Attribute): void {
    const { view, around, kind } = this;
    const { name } = a;
    const code = a.value !== true && !(Array.isArray(a.value) && !(a.value.length === 1 && a.value[0]!.type === 'ExpressionTag'));
    if (kind === 'component' && name.startsWith('--')) return this.lose('svelte-css-prop', `${name} on a component makes Svelte put an element around it that holds the value; write that element yourself.`, a);
    if (name === 'class' && kind === 'element') return void this.classes.push({ piece: a.value === true ? '' : this.pieceOf(a.value), at: a });
    if (name === 'style' && kind === 'element') return this.style(a);
    if (name === 'value' && this.isDefaultAgain(a)) return;
    if (/^on[a-z]/.test(name)) {
      if (code) {
        const { event, capture } = eventOf(name);
        const handler = view.value(this.expressionIn(a.value as ValuePart | ValuePart[]), around, true);
        if (kind === 'component') return void this.events.push({ name: publicName(name), handler, capture: false, passive: false, first: [], ...this.after(), at: this.at(a) });
        const listener: FormEvent = { name: event, handler, capture, passive: isPassive(event), first: [], ...this.after(), at: this.at(a) };
        if (!capture && this.el.type === 'RegularElement' && isDelegated(event)) this.delegated.add(listener);
        return void this.events.push(listener);
      }
      if (kind === 'element') return this.lose('svelte-inline-handler', `${name} holds a script as text, which the page runs by itself; write it as a function.`, a);
    }
    if (kind === 'component') {
      const react = publicName(name);
      if (name === 'style' && a.value !== true && view.o.site.project.takesStyleObject(this.file())) return this.style(a);
      const node = code ? view.o.template.expression(this.expressionIn(a.value as ValuePart | ValuePart[])) : null;
      const m = node && view.meaning(node, around);
      if (node && m?.is === 'snippet') {
        view.code.tookChain(node);
        const { args, children } = view.given(m.name, around);
        return void this.slots.push({ name: react, args, children });
      }
      // `art={ink ? art : undefined}`: given while a test holds
      const choice = node && t.isConditionalExpression(node) && t.isIdentifier(unwrap(node.alternate), { name: 'undefined' }) ? node : null;
      const chosen = choice && view.meaning(choice.consequent, around);
      if (choice && chosen?.is === 'snippet') {
        view.code.tookChain(choice.consequent);
        view.report.took(choice, choice.alternate);
        const { args, children } = view.given(chosen.name, around);
        view.report.trust('svelte-snippet-if', `The snippet ${react} is given only while a condition holds; in the form it is always given and may be empty.`, choice);
        return void this.slots.push({ name: react, args, children: [{ kind: 'when', branches: [{ test: view.value(choice.test, around), children }], at: this.at(a) }] });
      }
      const value = a.value === true ? true : this.valueOf(a.value);
      if (/^on[A-Z]/.test(react) && value !== true) {
        const handler = code ? view.value(this.expressionIn(a.value as ValuePart | ValuePart[]), around, view.o.site.project.ignoresResult(view.o.site.file, this.el.name, name)) : value;
        return void this.events.push({ name: react, handler, capture: false, passive: false, first: [], ...this.after(), at: this.at(a) });
      }
      return this.put(react, value, a);
    }
    const isOnOff = BOOLEAN_ATTRIBUTES.has(name.toLowerCase());
    if (a.value === true) return this.put(name, isOnOff ? true : t.stringLiteral(''), a);
    // a text on an attribute that is on or off is on, whatever it says
    if (isOnOff && !code) return this.put(name, true, a);
    const value = this.valueOf(a.value);
    const by = { framework: 'Svelte', trust: (message: string): void => view.report.trust('svelte-attribute-value', message, a as SvelteNode), took: (node: t.Node): void => view.report.took(node) };
    this.put(name, code ? asWritten(name, value, view.shape(value, around), by) : value, a);
  }

  /**
   * `<textarea defaultValue={x} value={untrack(() => x)}>`: Svelte's server writes the text of a textarea from `value`
   * only. Read once and the same as the default beside it, it says nothing more than the default does.
   */
  private isDefaultAgain(a: AST.Attribute): boolean {
    if (this.kind !== 'element' || this.el.name !== 'textarea') return false;
    const written = (x: AST.Attribute): t.Expression | null => (x.value === true || (Array.isArray(x.value) && x.value.some((part) => part.type === 'Text')) ? null : unwrap(this.view.o.template.expression(this.expressionIn(x.value as ValuePart | ValuePart[]))));
    const start = this.el.attributes.find((x): x is AST.Attribute => x.type === 'Attribute' && x.name === 'defaultValue');
    const [given, once] = [start ? written(start) : null, written(a)];
    if (!given || !t.isCallExpression(once) || this.view.o.site.names.api(once.callee) !== 'untrack') return false;
    const [read] = once.arguments;
    if (!isFunc(read) || read.params.length || !t.isExpression(read.body) || codeKey(unwrap(read.body)) !== codeKey(given)) return false;
    this.view.report.leftOut(once);
    return true;
  }

  private expressionIn(value: ValuePart | ValuePart[]): Code {
    const part = Array.isArray(value) ? value[0]! : value;
    return (part as Extract<ValuePart, { type: 'ExpressionTag' }>).expression;
  }

  /** The value of an attribute: a text, one piece of code, or both mixed, where null and undefined add nothing to the text. */
  valueOf(value: AST.Attribute['value']): t.Expression {
    if (value === true) return t.booleanLiteral(true);
    const { view, around } = this;
    const parts = (Array.isArray(value) ? value : [value]) as ValuePart[];
    if (parts.every((p) => p.type === 'Text')) {
      const text = parts.map((p) => (p as { data: string }).data).join('');
      // a component gets its text as a string of the script, where `\r` stays what it is
      return t.stringLiteral(this.kind === 'component' ? text : lineBreaks(text));
    }
    if (parts.length === 1) return view.value((parts[0] as Extract<ValuePart, { type: 'ExpressionTag' }>).expression, around);
    const quasis: string[] = [''];
    const expressions: t.Expression[] = [];
    for (const p of parts) {
      if (p.type === 'Text') quasis[quasis.length - 1] += lineBreaks(p.data);
      else {
        const inner = view.value(p.expression, around);
        const shape = view.shape(inner, around);
        expressions.push(only(shape, 'string', 'number', 'boolean') ? inner : t.logicalExpression('??', inner, t.stringLiteral('')));
        quasis.push('');
      }
    }
    return t.templateLiteral(quasis.map((q, i) => t.templateElement({ raw: q.replace(/[\\`]|\$\{/g, (c) => `\\${c}`), cooked: q }, i === quasis.length - 1)), expressions);
  }

  private pieceOf(value: Exclude<AST.Attribute['value'], true>): Piece {
    const made = this.valueOf(value);
    return t.isStringLiteral(made) && !made.loc ? made.value : made;
  }

  /** The file of the component this tag is, when it was handed in. */
  private file(): string | null {
    const { site } = this.view.o;
    return this.kind === 'component' ? site.project.component(site.file, this.el.name) : null;
  }

  /** `{...props}`. What stands in an object goes to an element as it is, and only the component's own rest is known to be in React's names. */
  private spread(a: AST.SpreadAttribute): void {
    const { view, around, kind } = this;
    const { own } = view.o;
    let value = view.value(a.expression, around);
    const [inReact] = own.given(value, 'domProps') ?? [];
    if (inReact) {
      own.tookCall(value);
      value = inReact;
    } else if (kind === 'element') this.spreadNames(value, a);
    this.attrs.push({ name: '...', value, at: this.at(a) });
  }

  /** A listener in an object has the name Svelte gives it, and no place in the form where that name counts. */
  private spreadNames(value: t.Expression, a: AST.SpreadAttribute): void {
    const { view, around } = this;
    const m = view.meaning(view.o.template.expression(a.expression as unknown as Code), around);
    if (m?.is === 'attrs') return;
    for (const p of parts(view.shape(value, around))) {
      if (p.is === 'nothing' || p.is === 'boolean') continue;
      if (p.is !== 'object' || !p.members || p.rest) return view.report.trust('svelte-spread-names', 'What is spread here is taken to hold attributes and no listeners; the files do not say what is in it.', a as SvelteNode);
      const listens = [...p.members.keys()].find((name) => /^on[a-z]/.test(name));
      if (listens) return this.lose('svelte-spread-listener', `${listens} stands in an object that is spread onto an element; write the listener on the element.`, a);
    }
  }

  /** `style="color: {color}"`: each declaration on its own, so that the form has one style with names. */
  private style(a: AST.Attribute): void {
    if (a.value === true) return;
    const parts = (Array.isArray(a.value) ? a.value : [a.value]) as ValuePart[];
    if (parts.length === 1 && parts[0]!.type === 'ExpressionTag') return void this.styles.push({ piece: this.valueOf(a.value), at: a });
    const codes: Code[] = [];
    // each piece of code stands in the text as a mark no style sheet can have
    const text = parts.map((p) => (p.type === 'Text' ? p.data : `\u0001${codes.push(p.expression) - 1}\u0001`)).join('');
    const members: t.ObjectProperty[] = [];
    for (const [name, value] of declarations(text)) {
      if (name.includes('\u0001')) return this.lose('svelte-style-name', 'The name of a style is worked out here while the page runs, so which one it is cannot be told.', a);
      const pieces = value.split('\u0001');
      const whole = pieces.length === 3 && !pieces[0] && !pieces[2];
      const made = whole ? this.view.value(codes[Number(pieces[1])]!, this.around) : this.valueOf(pieces.flatMap((p, i): ValuePart[] => (i % 2 ? [{ type: 'ExpressionTag', expression: codes[Number(p)]!, start: 0, end: 0 }] : p ? [{ type: 'Text', data: p, start: 0, end: 0 }] : [])) as unknown as AST.Attribute['value']);
      members.push(t.objectProperty(propertyName(name), made));
    }
    this.styles.push({ piece: t.objectExpression(members), at: a });
  }

  // Events of Svelte 4.

  /** `on:click|preventDefault={save}`; without a function the event goes on to whoever uses the component. */
  private on(a: AST.OnDirective): void {
    const { view, around, kind } = this;
    const event = a.name;
    const modifiers = a.modifiers as string[];
    let handler: t.Expression;
    if (a.expression) handler = view.value(a.expression, around, true);
    else {
      const prop = publicEvent(event);
      view.o.site.asks({ name: prop, type: null, optional: true, fallback: null, markup: false, at: this.at(a) });
      handler = id(prop);
    }
    if (kind === 'component') {
      if (modifiers.some((m) => m !== 'once')) this.lose('svelte-component-modifier', 'A component sends its own events, which have nothing to stop or prevent.', a);
      this.events.push({ name: publicEvent(event), handler, capture: false, passive: false, first: modifiers.includes('once') ? ['once'] : [], ...this.after(), at: this.at(a) });
      return;
    }
    if (modifiers.includes('trusted')) this.lose('svelte-trusted', 'The modifier |trusted lets only events of a person through, which the form has no word for; ask event.isTrusted in the function.', a);
    // the order in which Svelte wraps the listener, whatever order they are written in
    const first: FormEvent['first'] = [];
    if (modifiers.includes('once')) first.push('once');
    if (modifiers.includes('self')) first.push('self');
    if (modifiers.includes('preventDefault')) first.push('prevent');
    if (modifiers.includes('stopPropagation')) first.push('stop');
    if (modifiers.includes('stopImmediatePropagation')) handler = beforehand(handler, 'stopImmediatePropagation', view);
    this.events.push({ name: event, handler, capture: modifiers.includes('capture'), passive: modifiers.includes('passive') || (isPassive(event) && !modifiers.includes('nonpassive')), first, ...this.after(), at: this.at(a) });
  }

  // Attachments.

  /** `{@attach …}`: a function that is given the element when it is there, and gives back what to do when it goes. */
  private attach(a: AST.AttachTag): void {
    const { view, around } = this;
    const written = view.o.template.expression(a.expression as unknown as Code);
    const node = unwrap(written);
    if (this.ownAttachment(node, a)) return;
    const set = isFunc(node) ? callbackRef(node) : null;
    if (set) {
      // `(node) => { const set = …; set(node); return () => set(null); }` is how a ref function of React is written
      const { report } = view;
      report.took(written);
      report.leftOut(node);
      return this.fill(view.rewrite(copy(set), around, true));
    }
    const run = isFunc(node) ? node : t.isIdentifier(node) && !around.locals.has(node.name) ? view.o.site.uses.func(node.name) : null;
    const reads = run ? stateRead(run, view) : null;
    if (reads?.every((name) => /^on[A-Z]/.test(name) || view.o.site.table.cellOf(name)?.kind === 'prop' && /^on[a-z]/.test(name))) {
      if (reads.length) view.report.trust('svelte-attach-listener', `This attachment calls ${reads.join(' and ')}, and Svelte would run it anew for another function; the parent is taken to give the same one.`, a as SvelteNode);
    } else if (view.code.isState(isFunc(node) ? node.body : written)) {
      return this.lose('svelte-attach-follows', 'This attachment reads state, so Svelte runs it anew whenever that changes; the form has a ref that runs when the element comes and goes.', a);
    }
    const attached = view.value(a.expression, around);
    this.fill(run && givesFunction(run) ? attached : this.leavesQuietly(attached));
  }

  /** The attachments Morph writes for a form field (own-helpers.ts): what they stand for, and whether this is one. */
  private ownAttachment(node: t.Node, a: AST.AttachTag): boolean {
    const { report, o: { site } } = this.view;
    const name = t.isCallExpression(node) && t.isIdentifier(node.callee) ? node.callee.name : t.isIdentifier(node) ? node.name : null;
    const own = name && this.kind === 'element' ? site.project.ownName(site.file, name) : null;
    if (own?.name !== 'controlled' && own?.name !== 'touched') return false;
    if (own.name === 'touched') report.took(node);
    else {
      const given = t.isCallExpression(node) && isFunc(node.arguments[0]) ? unwrap(node.arguments[0].body as t.Expression) : null;
      const [member] = t.isObjectExpression(given) ? given.properties : [];
      const shown = this.el.attributes.find((x): x is AST.Attribute => x.type === 'Attribute' && t.isObjectProperty(member) && x.name === keyOf(member));
      // it has to put back what the field is given, or it stands for something else
      if (!t.isObjectProperty(member) || !shown || shown.value === true || codeKey(unwrap(this.view.o.template.expression(this.expressionIn(shown.value as ValuePart | ValuePart[])))) !== codeKey(unwrap(member.value as t.Expression))) return false;
      report.leftOut(node);
      this.put('$controlled', true, a);
    }
    report.trust('svelte-own-file', `${name} comes from a file Morph writes: ${STANDS_FOR[own.file]}.`, a as SvelteNode);
    return true;
  }

  /**
   * A ref function that gives nothing back is called once more, with null, when the element goes. An attachment is not, so
   * one that may give nothing back is called from a function that always does.
   */
  private leavesQuietly(attached: t.Expression): t.Expression {
    const { site } = this.view.o;
    const [node, undo] = [site.fresh('node'), site.fresh('undo')];
    const call = t.callExpression(attached, [id(node)]);
    return t.arrowFunctionExpression([id(node)], t.blockStatement([
      t.variableDeclaration('const', [t.variableDeclarator(id(undo), call)]),
      t.returnStatement(t.arrowFunctionExpression([], t.optionalCallExpression(id(undo), [], true))),
    ]));
  }

  /** Puts the classes and styles together, once everything on the tag is known. */
  private finish(): void {
    const { view, around } = this;
    const { site } = view.o;
    const took = (...nodes: t.Node[]): void => view.report.took(...nodes);
    const [firstClass] = this.classes;
    const [firstStyle] = this.styles;
    // a directive is put on after the text of the attribute, whichever is written first
    this.classes.sort((a, b) => Number(a.at.type === 'ClassDirective') - Number(b.at.type === 'ClassDirective'));
    this.styles.sort((a, b) => Number(a.at.type === 'StyleDirective') - Number(b.at.type === 'StyleDirective'));
    this.decided();
    this.own.settle(this.styles.map((s) => s.piece));
    if (firstClass) this.place('class', classOf(this.classes.map((c) => c.piece), site.shapes, around.shapes, took), firstClass.at);
    if (firstStyle) {
      const value = styleOf(this.styles.map((s) => s.piece), { shapes: site.shapes, locals: around.shapes, took, pixels: false, own: view.o.own, framework: 'Svelte', trust: (message) => view.report.trust('svelte-style-numbers', message, firstStyle.at as SvelteNode) });
      this.place('style', value, firstStyle.at);
    }
  }

  /**
   * `class:active={on}` alone decides about `active`: while it is off, Svelte also takes that name out of the text beside it.
   * A name written in the text is therefore left to the directive.
   */
  private decided(): void {
    const names = new Set(this.classes.flatMap(({ at }) => (at.type === 'ClassDirective' ? [at.name] : [])));
    if (!names.size) return;
    for (const c of this.classes) {
      if (c.at.type === 'ClassDirective') continue;
      if (typeof c.piece === 'string') {
        c.piece = without(c.piece, names);
        continue;
      }
      if (t.isTemplateLiteral(c.piece)) {
        c.piece.quasis.forEach((q, i, all) => {
          const touches = { start: i > 0, end: i < all.length - 1 };
          q.value = { raw: without(q.value.raw, names, touches), cooked: without(q.value.cooked ?? '', names, touches) };
        });
      }
      const inCode = [...names].find((name) => mayHold(c.piece as t.Expression, name));
      if (inCode) return this.lose('svelte-class-off', `${inCode} is among the class names given here as code, and class:${inCode} takes it away again while it is off, which the form has no word for; leave it to one of the two.`, c.at);
      if (!isKnown(c.piece)) this.view.report.trust('svelte-class-directive', `The class names worked out here are taken not to hold ${[...names].join(' or ')}, which a directive beside them would take away again.`, c.at as SvelteNode);
    }
  }

  /** Puts an attribute where its first piece is written, so its place against a spread is kept. */
  private place(name: string, value: t.Expression, first: Given): void {
    const { line, column } = this.at(first);
    const before = this.attrs.findIndex((a) => a.at.line > line || (a.at.line === line && a.at.column > column));
    const attr = { name, value, at: this.at(first) };
    if (before < 0) this.attrs.push(attr);
    else {
      this.attrs.splice(before, 0, attr);
      for (const e of [...this.events, ...this.motion.props]) if (e.after !== undefined && e.after > before) e.after++;
    }
  }
}

/** A text of class names without some of them. `touches`: whether a value stands right before or after it, so that the word there goes on. */
function without(text: string, names: ReadonlySet<string>, touches = { start: false, end: false }): string {
  const whole = (word: string, at: number): boolean => !(touches.start && at === 0) && !(touches.end && at + word.length === text.length);
  return text.replace(/\S+/g, (word, at: number) => (names.has(word) && whole(word, at) ? '' : word)).replace(/ {2,}/g, ' ');
}

/** Whether a text in the code of a class holds this name. */
function mayHold(code: t.Expression, name: string): boolean {
  let found = false;
  const has = (text: string): void => void (found ||= text.split(/\s+/).includes(name));
  t.traverseFast(code, (n) => {
    if (t.isStringLiteral(n)) has(n.value);
    else if (t.isTemplateElement(n)) has(n.value.cooked ?? '');
  });
  return found;
}

/** Whether every text the code of a class can give stands in it: `on ? 'a' : 'b'`. */
function isKnown(code: t.Expression): boolean {
  const n = unwrap(code);
  if (t.isStringLiteral(n) || t.isNullLiteral(n) || t.isBooleanLiteral(n) || (t.isIdentifier(n) && n.name === 'undefined')) return true;
  if (t.isConditionalExpression(n)) return isKnown(n.consequent) && isKnown(n.alternate);
  if (t.isLogicalExpression(n)) return (n.operator === '&&' || isKnown(n.left)) && isKnown(n.right);
  if (t.isTemplateLiteral(n)) return n.expressions.every((e) => t.isExpression(e) && isKnown(e));
  return false;
}

/** Whether a function gives back another one however it ends. */
function givesFunction(fn: t.Function): boolean {
  if (fn.async || fn.generator) return false;
  if (!t.isBlockStatement(fn.body)) return isFunc(unwrap(fn.body));
  let all = true;
  walkCode(fn.body, {
    enter: (n) => {
      if (t.isFunction(n)) return false;
      if (t.isReturnStatement(n) && !isFunc(n.argument && unwrap(n.argument))) all = false;
      return undefined;
    },
  });
  return all && t.isReturnStatement(fn.body.body.at(-1));
}

/** The names of the state a function reads when it is called, by the names the script has for them. */
function stateRead(fn: t.Function, view: View): string[] {
  const names = new Set<string>();
  walkCode(fn.body, {
    enter: (n, place) => (t.isFunction(n) && !runsAtOnce(n, place.parent) ? false : undefined),
    name: (n, place) => void (t.isIdentifier(n) && place.role !== 'declare' && !inScope(place.scope, n.name) && !fn.params.some((p) => namesOf(p).includes(n.name)) && readsState(n, view.o.site) && names.add(n.name)),
  });
  return [...names];
}

/** `event.stopImmediatePropagation()` before a listener. */
function beforehand(handler: t.Expression, method: string, view: View): t.Expression {
  const event = view.o.site.fresh('event');
  const call = isFunc(unwrap(handler)) ? t.callExpression(handler, [id(event)]) : t.optionalCallExpression(handler, [id(event)], true);
  return t.arrowFunctionExpression([id(event)], t.blockStatement([t.expressionStatement(t.callExpression(t.memberExpression(id(event), id(method)), [])), t.expressionStatement(call)]));
}

/** The function in `(node) => { const set = F; set(node); return () => set(null); }`, or null for any other. */
function callbackRef(fn: Func): t.Expression | null {
  if (!t.isBlockStatement(fn.body) || fn.body.body.length !== 3 || !t.isIdentifier(fn.params[0])) return null;
  const [made, call, end] = fn.body.body;
  const d = t.isVariableDeclaration(made, { kind: 'const' }) ? made.declarations[0] : null;
  if (!d?.init || !t.isIdentifier(d.id)) return null;
  const calls = (value: t.Expression): string => codeKey(t.callExpression(id((d.id as t.Identifier).name), [value]));
  if (!t.isExpressionStatement(call) || codeKey(call.expression) !== calls(id(fn.params[0].name))) return null;
  const leave = t.isReturnStatement(end) && end.argument ? unwrap(end.argument) : null;
  return isFunc(leave) && !leave.params.length && t.isExpression(leave.body) && codeKey(leave.body) === calls(t.nullLiteral()) ? d.init : null;
}

/** An element, with what is in it. */
export function elementNode(n: AST.RegularElement | AST.SvelteElement, around: Around, view: View): FormNode[] {
  const tag = n.type === 'RegularElement' ? n.name : null;
  const slot = n.attributes.filter((a) => a.type === 'Attribute' && a.name === 'xmlns');
  slot.forEach((a) => view.report.took(a as SvelteNode));
  const written = new Written(n, around, view, 'element', new Set(slot));
  const svg = tag === 'svg' || (around.svg && tag !== 'foreignObject');
  const inner: Around = { ...around, element: tag, svg, svgText: svg && (around.svgText || tag === 'text'), keeps: around.keeps || tag === 'pre' || tag === 'textarea' };
  let children = view.nodes(n.fragment, inner);
  if (tag === 'textarea' && children.length) {
    // what stands in a <textarea> is the text it holds
    const value = textIn(children);
    if (value) {
      written.attrs.push({ name: 'value', value, at: children[0]!.at });
      view.report.took(...(n.fragment.nodes as SvelteNode[]));
    }
    children = [];
  }
  const at = view.at(n);
  const motion = written.motion.props.length ? written.motion : null;
  if (tag !== null) return [{ kind: 'element', tag, attrs: written.attrs, events: written.events, ref: written.ref, motion, children, at }];
  // `<svelte:element this={tag}>`: an element picked while the page runs, and none at all without a tag
  const picks = view.value((n as AST.SvelteElement).tag, around);
  const props = written.attrs.map((a) => (a.name === '...' ? a : { ...a, name: publicName(a.name) }));
  const events = written.events.map((e) => ({ ...e, name: `${publicEvent(e.name)}${e.capture ? 'Capture' : ''}` }));
  const node: FormNode = { kind: 'component', name: 'svelte:element', picks, props, events, ref: written.ref, slots: children.length ? [{ name: 'children', args: [], children }] : [], at };
  if (motion) view.report.loseAll('svelte-picked-motion', 'An element that is picked while the page runs is animated here, which the form has no place for.', n);
  if (only(view.shape(picks, around), 'string')) return [node];
  return [{ kind: 'when', branches: [{ test: copy(picks), children: [node] }], at }];
}

/** The text of a <textarea>, as one expression. */
function textIn(children: FormNode[]): t.Expression | null {
  if (!children.every((c) => c.kind === 'text' || c.kind === 'value')) return null;
  const [first] = children;
  if (children.length === 1 && first) return first.kind === 'text' ? t.stringLiteral(first.value) : (first as Extract<FormNode, { kind: 'value' }>).expr;
  const quasis: string[] = [''];
  const expressions: t.Expression[] = [];
  for (const c of children) {
    if (c.kind === 'text') quasis[quasis.length - 1] += c.value;
    else if (c.kind === 'value') {
      expressions.push(c.expr);
      quasis.push('');
    }
  }
  return t.templateLiteral(quasis.map((q, i) => t.templateElement({ raw: q.replace(/[\\`]|\$\{/g, (x) => `\\${x}`), cooked: q }, i === quasis.length - 1)), expressions);
}

