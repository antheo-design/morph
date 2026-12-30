import * as t from '@babel/types';
import { TmplAstBoundAttribute, TmplAstElement, TmplAstForLoopBlock, TmplAstTemplate } from '@angular/compiler';
import type { Meaning } from '../../form/live/meaning.js';
import type { Shape } from '../../form/live/shapes.js';
import { capitalize } from '../../form/live/attributes.js';
import { called, id, isFunc, isMember, isUndefined, keyOf, memberKey, standsAt } from '../../form/live/tree.js';
import { typeArgument } from '../../form/live/types.js';
import { replaces } from '../../form/live/uses.js';
import { handedRest, type HandedOn } from './handed-rest.js';
import { widened, withMissing } from '../../form/live/values.js';
import { propLocal, writeCell } from '../../form/names.js';
import { copy, freeNames } from '../../form/rename.js';
import { sameCode } from '../../form/same.js';
import { unwrap } from '../../form/scope.js';
import type { FormProp } from '../../form/types.js';
import { tookFunction } from './code.js';
import { THIS } from './expressions.js';
import { usesOwnThis, visitTemplate, type Template } from './parse.js';
import { isSignalCall, type ClassFacts, type InputFacts, type OutputFacts } from './project.js';
import { innerType, NOTHING, Setup, type Named, type Reading } from './setup.js';
import { SCRIPT } from './site.js';

type Member = t.ClassBody['body'][number];

/** An object written in the class that only an animation of the template is given. */
export interface Written {
  object: t.ObjectExpression;
  took(): void;
}

const MOTION_INPUTS = /^motion(?:Layout|Drag|Presence)?$/;

/** What a component has beyond a function with signals: what its parent gives it, the elements it finds, and its life. */
export class ComponentSetup extends Setup {
  readonly props: FormProp[] = [];
  /** the name of the gathered attributes in the form */
  rest: string | null = null;
  forwards: string | null = null;
  refType: t.TSType | null = null;
  /** the element ref a template reference (\`#panel\`) fills, by the reference */
  readonly refs = new Map<string, string>();
  /** objects for an animation, by the member that holds each */
  readonly objects = new Map<string, Written>();
  private readonly folded = new Set<string>();
  /** inputs that are there to be handed on to another component with the gathered attributes, by the binding that does it */
  handed: ReadonlyMap<TmplAstBoundAttribute, HandedOn> = new Map();
  private readonly known = new Map<Member, Reading>();

  constructor(
    s: ConstructorParameters<typeof Setup>[0],
    private readonly facts: ClassFacts,
    private readonly template: Template,
    /** a statement of the constructor that is read elsewhere */
    private readonly isRead: t.Statement | null = null,
  ) {
    super(s);
  }

  /** Reads the class, member by member. What a parent sees comes first, because those names are public. */
  readClass(): void {
    const members = this.facts.node.body.body;
    this.gathered(members);
    this.handed = handedRest(this.facts, this.template, this.s.uses, (n) => this.s.project.matches(this.facts, n));
    for (const { input } of this.handed.values()) this.folded.add(input.member);
    if (this.handed.size) this.s.report.trust('angular-named-attributes', `${[...this.handed.values()].map((h) => h.input.name).join(', ')} are inputs only so that a parent can name them: they are handed on with the attributes the component has no name for, and are read as some of those.`, this.facts.rest!.node);
    this.animated(members);
    this.kept(members);
    for (const input of this.facts.inputs) this.known.set(input.node, this.input(input));
    for (const output of this.facts.outputs) this.known.set(output.node, this.output(output));
    const queries = members.filter((m): m is t.ClassProperty => t.isClassProperty(m) && this.queryOf(m) !== null);
    for (const m of queries) this.known.set(m, this.query(m, this.queryOf(m)!));
    // what is known of others (the life of the component, the element behind a query) comes before what uses it
    const isInject = (m: Member): boolean => t.isClassProperty(m) && t.isCallExpression(m.value) && this.s.names.api(m.value.callee) === 'inject';
    for (const m of [...members.filter(isInject), ...members.filter((x) => !isInject(x))]) if (!this.known.has(m) && !t.isClassMethod(m, { kind: 'constructor' })) this.known.set(m, this.member(m));
    const made = members.find((m): m is t.ClassMethod => t.isClassMethod(m, { kind: 'constructor' }));
    const readings = members.filter((m) => m !== made).map((m) => this.known.get(m)!);
    for (const r of readings) r.shape?.();
    for (const r of readings) r.read();
    if (made) this.constructed(made);
    for (const life of this.later) life();
  }

  /** what runs after the constructor: the methods Angular calls */
  private readonly later: (() => void)[] = [];

  private constructed(made: t.ClassMethod): void {
    const { report } = this.s;
    report.took(made, made.key, made.body);
    if (made.params.length) return report.loseAll('angular-constructor-inject', 'The constructor is given what it needs as parameters; the form has no word for what stands behind them. Use inject().', made);
    this.read(made.body.body.filter((s) => s !== this.isRead));
  }

  private to(name: string, at: t.Node): Named {
    return {
      name,
      at,
      mean: (m) => {
        this.s.members.set(name, m);
        this.s.table.mean(`${THIS}.${name}`, m);
      },
    };
  }

  private member(m: Member): Reading {
    const { s } = this;
    const { report } = s;
    if (t.isTSIndexSignature(m) || t.isTSDeclareMethod(m)) return NOTHING;
    const refuse = (code: string, message: string): Reading => {
      const name = 'key' in m && !t.isPrivateName(m.key) ? keyOf(m as t.ClassProperty) : null;
      if (name) this.to(name, m).mean({ is: 'lost' });
      return { read: () => report.loseAll(code, message, m) };
    };
    if ('decorators' in m && m.decorators?.length) return refuse('angular-member-decorator', 'This member has a decorator, which this reader has no reading for; write it as a signal (input(), output(), viewChild()).');
    if ('static' in m && m.static) return refuse('angular-static', 'A static member is shared by all components of the class; put it in the file beside it.');
    if (t.isClassMethod(m)) return this.method(m, refuse);
    if (!t.isClassProperty(m)) return refuse('angular-member', 'This kind of member has no reading here.');
    const name = keyOf(m);
    if (name === null) return refuse('angular-member', 'The name of this member is worked out while the code runs.');
    if (m.declare) return NOTHING;
    const type = t.isTSTypeAnnotation(m.typeAnnotation) ? m.typeAnnotation.typeAnnotation : null;
    if (this.objects.has(name)) return NOTHING;
    if (this.rest !== null && this.folds === m) return NOTHING;
    return this.value(this.to(name, m), m.value ?? null, type, () => report.took(m, m.key));
  }

  private method(m: t.ClassMethod, refuse: (code: string, message: string) => Reading): Reading {
    const { s } = this;
    const { report } = s;
    const name = keyOf(m);
    if (name === null) return refuse('angular-member', 'The name of this member is worked out while the code runs.');
    if (usesOwnThis(m.body)) return refuse('angular-this', 'A function inside this method has a `this` of its own, and what that is cannot be told.');
    const fn = standsAt(t.functionExpression(null, m.params as t.FunctionExpression['params'], m.body, m.generator, m.async), m);
    fn.returnType = m.returnType ?? null;
    fn.typeParameters = m.typeParameters ?? null;
    const took = (): void => report.took(m, m.key, m.body);
    if (m.kind === 'get') {
      const form = s.table.claim(name, 'derived');
      this.to(name, m).mean({ is: 'place', cell: { name: form, kind: 'derived', write: { by: 'nobody', why: 'it is worked out from other values' }, deep: false }, path: [] });
      return {
        shape: () => void s.table.shapes.set(form, s.shapes.of(s.code.rewrite(copy(called(fn)), SCRIPT))),
        read: () => {
          took();
          tookFunction(fn, m, report);
          s.steps.push({ kind: 'derived', name: form, value: s.code.rewrite(copy(called(fn)), SCRIPT), memo: false, type: t.isTSTypeAnnotation(m.returnType) ? m.returnType.typeAnnotation : null, at: s.at(m) });
        },
      };
    }
    if (m.kind !== 'method') return refuse('angular-setter', `${name} is set through the class here; write a method that sets a signal.`);
    const life = LIFE.get(name);
    if (life === null) return refuse('angular-life', `Angular calls ${name} by itself, and the form has no step that runs then.`);
    if (life) {
      return {
        read: () => {
          took();
          this.later.push(() => {
            if (life === 'leave') return this.effects.leave(fn, m);
            const body = s.code.rewrite(copy(m.body), { ...SCRIPT, unused: true });
            if (life === 'once') s.steps.push({ kind: 'run', statements: [body], at: s.at(m) });
            else this.effects.push('before-paint', life, body, m);
          });
        },
      };
    }
    let usesClass = false;
    t.traverseFast(m.body, (n) => void (t.isIdentifier(n, { name: THIS }) && (usesClass = true)));
    const to = this.to(name, m);
    const reading = this.func({ ...to, mean: (meaning) => (to.mean(meaning), usesClass && s.code.methods.set(meaning, name)) }, fn, took);
    return reading;
  }

  /** The options of an input, an output or a query, which are names; one that says more is reported. */
  private options(call: t.CallExpression, at: number, known: readonly string[]): void {
    const { report } = this.s;
    const [options, more] = call.arguments.slice(at);
    if (!options) return;
    const isPlain = (p: t.ObjectExpression['properties'][number]): boolean => t.isObjectProperty(p) && known.includes(keyOf(p) ?? '') && (t.isStringLiteral(p.value) || keyOf(p) === 'transform');
    if (!more && t.isObjectExpression(options) && options.properties.every(isPlain)) report.leftOut(options);
    else report.loseAll('angular-options', 'An option is given here that this reader has no reading for.', call);
  }

  // What the parent gives.

  private input(input: InputFacts): Reading {
    const { s } = this;
    const { report } = s;
    const { node, call, react, fallback } = input;
    const to = this.to(input.member, node);
    const took = (): void => {
      report.took(node, node.key, node.value, call, call.callee);
      if (isMember(call.callee)) report.took(call.callee.object, call.callee.property);
      this.options(call, input.optional ? 1 : 0, ['alias', 'debugName', 'transform']);
    };
    if (this.facts.rest === input) {
      const name = this.rest ?? s.table.claim(input.member, 'rest');
      this.rest = name;
      s.table.fix(name, 'rest', { is: 'object', members: null });
      to.mean({ is: 'getter', value: id(name) });
      return {
        read: () => {
          took();
          report.leftOut(call.arguments[0]);
          report.trust('angular-rest-input', `A parent gives the attributes this component has no input for as members of ${input.name}, and the form has them as the rest of its props.`, node);
        },
      };
    }
    if (this.folded.has(input.member)) {
      // only handed on with the rest, under its own name: in the form it is one of the gathered props
      to.mean({ is: 'lost' });
      return { read: () => (took(), report.leftOut(call.arguments[0])) };
    }
    if (this.facts.given === input) {
      s.asks({ name: 'children', type: null, optional: true, fallback: null, markup: true, asked: true, at: s.at(node) });
      to.mean({ is: 'getter', value: id(propLocal('children')) });
      return {
        read: () => {
          took();
          report.leftOut(call.arguments[0]);
          report.trust('angular-given-children', `${input.name} is how a parent says whether it put anything between the tags, and the form asks the children themselves.`, node);
        },
      };
    }
    const type = input.type?.type ?? null;
    if (input.transform) {
      const standsIn = fallback ? standsInFor(input.transform, fallback) : null;
      if (standsIn === 'undefined' || (standsIn === 'nothing' && !allowsNull(type))) {
        if (standsIn === 'nothing') report.trust('angular-default-null', `No parent gives null as ${input.name}: the default stands in for it here, and in React only for undefined.`, node);
      } else return this.lost(to, 'angular-input-transform', `What a parent gives ${input.name} is changed before the component sees it; do that in a computed.`);
    }
    const markup = type !== null && isTemplate(type);
    const local = propLocal(react);
    const given: Shape = input.type ? s.shapes.ofType(input.type) : fallback ? widened(s.shapes.of(fallback)) : { is: 'unknown' };
    const shape = input.optional && !fallback ? withMissing(given, true) : given;
    s.table.fix(local, 'prop', markup ? { is: 'choice', of: [{ is: 'markup' }, { is: 'nothing' }] } : shape);
    if (markup) {
      const meaning: Meaning = { is: 'api', name: `the template ${input.name}` };
      to.mean(meaning);
      s.code.queries.set(meaning, { is: 'slot', prop: local });
    } else if (input.model && this.isWritten(input.member)) this.written(input, to, local, shape);
    else this.ref(to, { name: local, kind: 'prop', write: { by: 'nobody', why: 'it belongs to the parent' } });
    this.props.push({
      name: react,
      type: markup ? null : type,
      optional: input.optional,
      fallback: fallback && !isUndefined(unwrap(fallback)) ? copy(fallback) : null,
      markup,
      at: s.at(node),
    });
    return { read: () => (took(), fallback && isUndefined(unwrap(fallback)) ? report.leftOut(fallback) : undefined) };
  }

  private isWritten(member: string): boolean {
    return this.s.uses.of(member).some((u) => {
      const [up, above] = u.above;
      return isMember(up) && t.isIdentifier(up.property) && /^(?:set|update)$/.test(up.property.name) && t.isCallExpression(above) && above.callee === up;
    }) || this.boundTwice.has(member);
  }

  /** members a template binds both ways: `[(ngModel)]="value"` */
  readonly boundTwice = new Set<string>();

  /** A `model` the class writes: the component keeps the new value, and the parent is told of it. */
  private written(input: InputFacts, to: Named, prop: string, shape: Shape): void {
    const { s } = this;
    const kept = s.table.claim(`${prop}Now`, 'cell', shape);
    const setter = s.table.claim(`set${capitalize(prop)}`, 'function');
    this.ref(to, { name: kept, kind: 'cell', write: { by: 'call', name: setter } });
    const at = s.at(input.node);
    const next = s.fresh('next');
    const tells = propLocal(`on${capitalize(input.react)}Change`);
    s.steps.push({ kind: 'cell', name: kept, init: id(prop), lazy: false, type: input.type?.type ?? null, at });
    s.steps.push({ kind: 'effect', when: 'before-update', deps: [id(prop)], body: t.blockStatement([t.expressionStatement(writeCell(kept, id(prop)))]), at });
    const tell = t.expressionStatement(t.optionalCallExpression(id(tells), [id(next)], true));
    s.steps.push({ kind: 'function', name: setter, node: t.arrowFunctionExpression([id(next)], t.blockStatement([t.expressionStatement(writeCell(kept, id(next))), tell])), at });
  }

  private output(output: OutputFacts): Reading {
    const { s } = this;
    const { node, call, react } = output;
    const local = propLocal(react);
    const meaning: Meaning = { is: 'api', name: `the output ${output.name}` };
    this.to(output.member, node).mean(meaning);
    s.code.outputs.set(meaning, local);
    if (this.props.some((p) => p.name === react)) return { read: () => s.report.loseAll('angular-output-name', `The output ${output.name} is the prop ${react} in the form, and there is an input of that name already.`, node) };
    this.asListener(react, output.type?.type ?? null, node);
    return {
      read: () => {
        s.report.took(node, node.key, node.value, call, call.callee);
        this.options(call, 0, ['alias', 'debugName']);
      },
    };
  }

  /** The prop a parent is told through: a function that is given the new value. */
  private asListener(react: string, type: t.TSType | null, node: t.Node): void {
    const value = id('value');
    if (type) value.typeAnnotation = t.tsTypeAnnotation(copy(type));
    const none = !type || t.isTSVoidKeyword(type);
    this.props.push({ name: react, type: t.tsFunctionType(null, none ? [] : [value], t.tsTypeAnnotation(t.tsVoidKeyword())), optional: true, fallback: null, markup: false, listener: true, at: this.s.at(node) });
    this.s.table.fix(propLocal(react), 'prop', { is: 'choice', of: [{ is: 'function', gives: () => ({ is: 'nothing' }) }, { is: 'nothing' }] });
  }

  /** The members a model tells its parent through. */
  tellers(): void {
    for (const input of this.facts.inputs) {
      const name = `on${capitalize(input.react)}Change`;
      if (input.model && !this.props.some((p) => p.name === name)) this.asListener(name, input.type?.type ?? null, input.node);
    }
  }

  // The gathered attributes.

  /** the member that puts the rest together: `props = computed(() => ({ ...given({ name: this.name() }), ...this.restProps() }))` */
  private folds: Member | null = null;

  private gathered(members: readonly Member[]): void {
    const { s } = this;
    const { rest } = this.facts;
    if (!rest) return;
    for (const m of members) {
      const name = t.isClassProperty(m) ? keyOf(m) : null;
      const call = t.isClassProperty(m) && m.value ? unwrap(m.value) : null;
      if (!t.isClassProperty(m) || name === null || !t.isCallExpression(call) || s.names.api(call.callee) !== 'computed') continue;
      const fn = t.isExpression(call.arguments[0]) ? unwrap(call.arguments[0]) : null;
      const object = isFunc(fn) ? unwrap(called(fn)) : null;
      if (!isFunc(fn) || !t.isObjectExpression(object)) continue;
      const [own, last, more] = object.properties;
      const spread = object.properties.at(-1);
      if (more || !t.isSpreadElement(spread) || this.memberOf(spread.argument) !== rest.member) continue;
      const [first] = own !== spread && t.isSpreadElement(own) ? (s.own.given(own.argument, 'given') ?? []) : [];
      const listed = first ? unwrap(first) : null;
      if (own !== spread && (last !== spread || !t.isObjectExpression(listed))) continue;
      const names = new Map<string, t.ObjectProperty>();
      let plain = true;
      for (const p of t.isObjectExpression(listed) ? listed.properties : []) {
        const key = t.isObjectProperty(p) ? keyOf(p) : null;
        const input = t.isObjectProperty(p) && t.isExpression(p.value) ? this.facts.inputs.find((i) => i.member === this.memberOf(p.value as t.Expression)) : undefined;
        if (key === null || !input || input.react !== key || input.fallback || !input.optional || s.uses.of(input.member).length !== 1) plain = false;
        else names.set(input.member, p as t.ObjectProperty);
      }
      if (!plain || (names.size && s.uses.of(rest.member).length > 1)) continue;
      names.forEach((_, member) => this.folded.add(member));
      this.folds = m;
      const form = s.table.claim(name, 'rest', { is: 'object', members: null });
      this.rest = form;
      this.to(name, m).mean({ is: 'getter', value: id(form) });
      s.report.leftOut(m);
      if (names.size) s.report.trust('angular-named-attributes', `${[...names.keys()].join(', ')} are inputs only so that a parent can name them: they are handed on with the attributes the component has no name for, and are read as some of those.`, m);
      return;
    }
  }

  /** The member of the class an expression reads: `this.name()` */
  private memberOf(node: t.Expression): string | null {
    const n = unwrap(node);
    const callee = t.isCallExpression(n) && !n.arguments.length ? unwrap(n.callee as t.Expression) : null;
    return t.isMemberExpression(callee) && !callee.computed && t.isIdentifier(callee.object, { name: THIS }) && t.isIdentifier(callee.property) ? callee.property.name : null;
  }

  /** Finds the objects of the class that only an animation in the template is given: `divMotion: MotionProps = { … }`. */
  private animated(members: readonly Member[]): void {
    const { s } = this;
    const given = new Map<string, number>();
    visitTemplate(this.template.nodes, (node) => {
      if (!(node instanceof TmplAstElement) && !(node instanceof TmplAstTemplate)) return;
      for (const i of node.inputs) {
        if (!(i instanceof TmplAstBoundAttribute) || !MOTION_INPUTS.test(i.name)) continue;
        const code = this.template.code.expression(i.value);
        const n = code && unwrap(code);
        const name = t.isIdentifier(n) ? n.name : t.isCallExpression(n) && t.isIdentifier(n.callee) && !n.arguments.length ? n.callee.name : null;
        if (name) given.set(name, (given.get(name) ?? 0) + 1);
      }
    });
    for (const m of members) {
      const name = t.isClassProperty(m) ? keyOf(m) : null;
      if (!t.isClassProperty(m) || !m.value || name === null || given.get(name) !== s.uses.of(name).length || !given.has(name)) continue;
      const made = this.objectIn(m);
      if (made) this.objects.set(name, made);
    }
  }

  /** The object a member holds, or gives when it is called; the constants before it are put where they are read. */
  private objectIn(m: t.ClassProperty): Written | null {
    const { s } = this;
    const value = unwrap(m.value!);
    if (t.isObjectExpression(value)) return { object: value, took: () => s.report.took(m, m.key, m.value, value) };
    const fn = t.isCallExpression(value) && s.names.api(value.callee) === 'computed' && value.arguments.length === 1 && t.isExpression(value.arguments[0]) ? unwrap(value.arguments[0]) : null;
    if (!t.isCallExpression(value) || !isFunc(fn) || fn.async) return null;
    const made = this.withoutHeads(fn, (call) => this.isSignalMember(call));
    const object = made && unwrap(made.value);
    if (!made || !t.isObjectExpression(object)) return null;
    return { object, took: () => (s.report.took(m, m.key, m.value, value, value.callee, value.arguments[0], object), made.took()) };
  }

  /** `this.open()`, where the class says that `open` is a signal; for what is asked before the names have a meaning. */
  private isSignalMember(call: t.CallExpression | t.OptionalCallExpression): boolean {
    const name = this.memberOf(call as t.CallExpression);
    return this.facts.node.body.body.some((m) => t.isClassProperty(m) && keyOf(m) === name && t.isCallExpression(m.value) && isSignalCall(this.s.names.api(m.value.callee)));
  }

  // Elements.

  /** the element behind each function that only keeps it: `keep = (node) => { this.input = node; }` with `[bindRef]="keep"` */
  readonly keepers = new Map<string, string>();
  /** the same element for a reference on the tag (`#el`), so that a query of it is no second ref */
  private readonly shared = new Map<string, string>();
  /** methods that give the function an element is handed to, as it stands in a list: `[bindRef]="rowRef(i)"` */
  readonly makers = new Map<string, { params: string[]; fn: t.Expression }>();

  /** A field that is set by nothing but the ref of one element is that element, and the form has a word for it. */
  private kept(members: readonly Member[]): void {
    const { s } = this;
    const { report } = s;
    const places = new Map<string, { node: TmplAstElement; inList: boolean; called: boolean }[]>();
    visitTemplate(this.template.nodes, (node, above) => {
      if (!(node instanceof TmplAstElement) || !s.project.matches(this.facts, node).some((x) => x.is === 'class' && x.own === 'bind-ref')) return;
      for (const i of node.inputs) {
        const code = i.name === 'bindRef' ? this.template.code.expression(i.value) : null;
        const n = code && unwrap(code);
        const called = t.isCallExpression(n);
        const target = called ? n.callee : n;
        if (t.isIdentifier(target)) places.set(target.name, [...(places.get(target.name) ?? []), { node, inList: above.some((a) => a instanceof TmplAstForLoopBlock || a instanceof TmplAstTemplate), called }]);
      }
    });
    for (const m of members) {
      const name = t.isClassProperty(m) || t.isClassMethod(m) ? keyOf(m) : null;
      const at = name === null ? undefined : places.get(name);
      if (name === null || !at || at.length !== s.uses.of(name).length) continue;
      if (t.isClassMethod(m, { kind: 'method' }) && at.every((p) => p.called)) this.maker(m, name);
      const fn = t.isClassProperty(m) && m.value ? unwrap(m.value) : null;
      const [place, more] = at;
      if (!isFunc(fn) || !place || more || place.inList || place.called || fn.params.length !== 1 || !t.isIdentifier(fn.params[0]) || fn.async) continue;
      const [only, second] = t.isBlockStatement(fn.body) ? fn.body.body : [t.expressionStatement(fn.body)];
      const write = !second && t.isExpressionStatement(only) ? unwrap(only.expression) : null;
      if (!t.isAssignmentExpression(write, { operator: '=' }) || !t.isIdentifier(unwrap(write.right), { name: fn.params[0].name }) || !t.isMemberExpression(write.left) || write.left.computed || !t.isIdentifier(write.left.object, { name: THIS })) continue;
      const box = memberKey(write.left);
      const field = members.find((x): x is t.ClassProperty => t.isClassProperty(x) && box !== null && keyOf(x) === box);
      if (!field || box === null || (field.value && !t.isNullLiteral(unwrap(field.value))) || s.uses.of(box).filter(replaces).length !== 1) continue;
      const form = s.table.claim(box, 'element');
      const element: Meaning = { is: 'place', cell: { name: form, kind: 'element', write: { by: 'nobody', why: 'the ref of the element fills it' }, deep: false }, path: [] };
      this.to(box, field).mean(element);
      this.to(name, m).mean({ is: 'lost' });
      this.keepers.set(name, form);
      for (const r of place.node.references) if (!r.value) this.shared.set(r.name, form);
      this.known.set(m, { read: () => report.leftOut(m) });
      const written = t.isTSTypeAnnotation(field.typeAnnotation) ? field.typeAnnotation.typeAnnotation : null;
      const type = written && kindsOf(written).filter((x) => !t.isTSNullKeyword(x));
      this.known.set(field, {
        read: () => {
          report.leftOut(field);
          s.steps.push({ kind: 'element', name: form, type: type?.length === 1 ? type[0]! : null, at: s.at(field) });
        },
      });
    }
  }

  /** `rowRef(i) { return (el) => { this.rows[i] = el; }; }`: read where the template calls it. */
  private maker(m: t.ClassMethod, name: string): void {
    const { s } = this;
    const [only, more] = m.body.body;
    const inner = t.isReturnStatement(only) && only.argument ? unwrap(only.argument) : null;
    if (more || !isFunc(inner) || inner.async || !m.params.every((p) => t.isIdentifier(p))) return;
    const params = m.params.map((p) => (p as t.Identifier).name);
    this.to(name, m).mean({ is: 'lost' });
    this.known.set(m, {
      read: () => {
        s.report.took(m, m.key, m.body, only, (only as t.ReturnStatement).argument);
        m.params.forEach((p) => s.report.leftOut(p));
        // where a parameter stood, the form has what the template gives for it
        t.traverseFast(inner, (n) => void (t.isIdentifier(n) && params.includes(n.name) && s.report.took(n)));
        const whole = standsAt(t.arrowFunctionExpression(copy(m.params) as t.Identifier[], copy(inner)), m);
        this.makers.set(name, { params, fn: s.code.rewrite(whole, SCRIPT).body as t.Expression });
      },
    });
  }

  private queryOf(m: t.ClassProperty): t.CallExpression | null {
    const call = m.value ? unwrap(m.value) : null;
    return t.isCallExpression(call) && /^(?:view|content)Child(?:ren)?(?:\.required)?$/.test(this.s.names.api(call.callee) ?? '') ? call : null;
  }

  /** `panel = viewChild<ElementRef<HTMLDivElement>>('panel')`: the element with `#panel` on it. */
  private query(m: t.ClassProperty, call: t.CallExpression): Reading {
    const { s } = this;
    const { report } = s;
    const api = s.names.api(call.callee)!;
    const name = keyOf(m);
    const to = this.to(name ?? 'query', m);
    const [ref] = call.arguments;
    if (name === null || !t.isStringLiteral(ref) || !api.startsWith('viewChild') || api.startsWith('viewChildren')) {
      return this.lost(to, 'angular-query', `${api} is asked here for something this reader has no word for; it knows viewChild('name') for one element.`);
    }
    if (this.refs.has(ref.value)) return this.lost(to, 'angular-query', `Two queries ask for #${ref.value}; the form has one ref on an element.`);
    const written = typeArgument(call) ?? innerType(t.isTSTypeAnnotation(m.typeAnnotation) ? m.typeAnnotation.typeAnnotation : null);
    const type = t.isTSTypeReference(written) && t.isIdentifier(written.typeName) && s.names.from(written.typeName.name)?.name === 'ElementRef' ? (written.typeParameters?.params[0] ?? null) : null;
    const known = this.shared.get(ref.value);
    const form = known ?? s.table.claim(name, 'element');
    this.refs.set(ref.value, form);
    const element: Meaning = { is: 'place', cell: { name: form, kind: 'element', write: { by: 'nobody', why: 'Angular fills it' }, deep: false }, path: [] };
    const meaning: Meaning = { is: 'api', name: `the query ${name}` };
    to.mean(meaning);
    s.code.queries.set(meaning, { is: 'object', what: name, members: new Map([['nativeElement', element]]) });
    // a member written `public` is what a parent may reach; every other one is the component's own business
    const isPublic = m.accessibility === 'public';
    if (isPublic && !this.forwards) {
      this.forwards = form;
      this.refType = type;
    } else if (isPublic) return this.lost(to, 'angular-two-handles', 'A parent reaches two elements of this component; the form has one ref.');
    return {
      read: () => {
        report.took(m, m.key, m.value, call, call.callee, ref);
        if (isMember(call.callee)) report.took(call.callee.object, call.callee.property);
        this.options(call, 1, ['debugName']);
        if (!known) s.steps.push({ kind: 'element', name: form, type, at: s.at(m) });
      },
    };
  }
}

/** The methods Angular calls: once at the start, after the first render, after each, at the end. */
const LIFE = new Map<string, 'once' | 'mount' | 'every' | 'leave' | null>([
  ['ngOnInit', 'once'],
  ['ngAfterViewInit', 'mount'],
  ['ngAfterViewChecked', 'every'],
  ['ngOnDestroy', 'leave'],
  ['ngOnChanges', null],
  ['ngDoCheck', null],
  ['ngAfterContentInit', null],
  ['ngAfterContentChecked', null],
]);

/** `TemplateRef<…>`, possibly missing: markup a parent gives. */
export function isTemplate(type: t.TSType): boolean {
  const some = kindsOf(type).filter((x) => !t.isTSUndefinedKeyword(x) && !t.isTSNullKeyword(x));
  return some.length > 0 && some.every((x) => t.isTSTypeReference(x) && t.isIdentifier(x.typeName, { name: 'TemplateRef' }));
}

const kindsOf = (type: t.TSType): t.TSType[] => (t.isTSUnionType(type) ? type.types : [type]);

/**
 * `transform: (value) => value ?? DEFAULT`, with the default the input has anyway: what a parent leaves out or gives as
 * undefined is the default, as in React. Says which values the default stands in for, or null for any other function.
 */
function standsInFor(transform: t.Expression, fallback: t.Expression): 'undefined' | 'nothing' | null {
  const fn = unwrap(transform);
  if (!t.isArrowFunctionExpression(fn) || fn.async || fn.params.length !== 1 || !t.isIdentifier(fn.params[0]) || !t.isExpression(fn.body)) return null;
  const { name } = fn.params[0];
  const isGiven = (n: t.Node): boolean => t.isIdentifier(unwrap(n), { name });
  const isDefault = (n: t.Expression): boolean => sameCode(unwrap(n), unwrap(fallback)) && !freeNames(n).has(name);
  const body = unwrap(fn.body);
  if (t.isLogicalExpression(body, { operator: '??' })) return isGiven(body.left) && isDefault(body.right) ? 'nothing' : null;
  if (!t.isConditionalExpression(body) || !t.isBinaryExpression(body.test, { operator: '===' })) return null;
  const { left, right } = body.test;
  return isGiven(left) && isUndefined(unwrap(right)) && isDefault(body.consequent) && isGiven(body.alternate) ? 'undefined' : null;
}

/** Whether the type of an input says that null may be given. */
const allowsNull = (type: t.TSType | null): boolean => t.isTSNullKeyword(type) || (t.isTSUnionType(type) && type.types.some((x) => t.isTSNullKeyword(x)));
