import * as t from '@babel/types';
import { latestOf, propLocal, writeCell } from '../../form/names.js';
import { copy, freeNames } from '../../form/rename.js';
import { declaredIn, unwrap } from '../../form/scope.js';
import type { FormProp } from '../../form/types.js';
import { asGiven } from '../../form/live/defaults.js';
import { live } from './live.js';
import { TEMPLATE_GLOBALS } from './code.js';
import { ALL_PROPS, handedOn, type Around, type Handed } from './forwarding.js';
import { declaredEvents, declaredProps, defaultOf, formProp, openProp, statedOptions, withDefaults, type VueProp } from './macros.js';
import { OPEN, OPEN_KEY, type OpenTypes } from './open-props.js';
import type { Cell, Meaning } from '../../form/live/meaning.js';
import { camelize, capitalize, componentProp, eventProp } from './names.js';
import { parts, type Shape } from '../../form/live/shapes.js';
import { Setup, type Reading } from './setup.js';
import type { Site } from './site.js';
import type { TemplateRefs } from './template-refs.js';
import { funcOf, id, isMember, isUndefined, keyOf, memberKey, membersOf, resultOf, statement, isCall } from '../../form/live/tree.js';
import { typeArgument } from '../../form/live/types.js';
import { chainOf } from '../../form/live/uses.js';
import { MACROS } from './vue-names.js';

const SCRIPT = { world: 'script' } as const;

/** A `defineModel`: a prop, the event that asks for another value, and a value of the component's own in between. */
interface Model {
  prop: VueProp;
  written: string;
  call: t.CallExpression;
  options: Map<string, t.ObjectProperty | t.ObjectMethod> | null;
}

/** The setup of a component: what a composable can do, and the macros that say what the component takes and gives. */
export class ComponentSetup extends Setup {
  readonly props: FormProp[] = [];
  readonly options = { name: null as string | null, inheritAttrs: true };
  propsType: t.TSType | null = null;
  forwards: string | null = null;
  /** the types of packages that declare more props and events than the files name */
  readonly open: OpenTypes = { props: [], events: [], read: new Set() };
  private declared = new Map<string, VueProp>();
  /** the names of the setup that stand for the props as one object, or some of them */
  private readonly objects = new Map<string, Handed>();
  private readonly models = new Map<t.CallExpression, Model>();

  constructor(
    s: Site,
    refs: TemplateRefs,
    private readonly attrs: () => string,
  ) {
    super(s, refs);
  }

  private get context(): { file: string; files: Site['files']; shapes: Site['shapes']; report: Site['report']; open: OpenTypes } {
    const { file, files, shapes, report } = this.s;
    return { file, files, shapes, report, open: this.open };
  }

  /** Finds the props, events and models first: their names are public, so everything else makes room for them. */
  prepare(statements: t.Statement[]): void {
    for (const { call, pattern } of macrosIn(statements, this.s)) {
      const name = this.s.vue(call.callee);
      if (name === 'defineProps') this.takeProps(declaredProps(call, this.context), typeArgument(call), pattern);
      else if (name === 'withDefaults') {
        const [inner, defaults] = call.arguments;
        const props = t.isExpression(inner) ? unwrap(inner) : null;
        if (!t.isCallExpression(props) || this.s.vue(props.callee) !== 'defineProps') continue;
        const found = declaredProps(props, this.context);
        if (t.isExpression(defaults)) withDefaults(found, defaults, this.context);
        this.s.report.took(props, props.callee);
        this.takeProps(found, typeArgument(props), pattern);
      } else if (name === 'defineEmits') {
        const events = declaredEvents(call, this.context);
        for (const [event, p] of events) this.s.code.events.set(event, p.name);
        this.takeEvents([...events.values()]);
      }
      else if (name === 'defineModel') this.takeModel(call);
      if ((name === 'defineProps' || name === 'withDefaults') && t.isIdentifier(pattern)) this.objects.set(pattern.name, ALL_PROPS);
    }
    if (this.open.props.length) this.readByName(statements);
  }

  /**
   * The props of a package's type that the component reads by name. They are public names like the others, so they are
   * found before anything else takes a name: `props.side` in the script and the template, and a bare `side` in the template.
   */
  private readByName(statements: t.Statement[]): void {
    const { s } = this;
    const found = new Map<string, t.Node>();
    const add = (key: string, at: t.Node): void => void (!this.declared.has(key) && !found.has(key) && found.set(key, at));
    for (const [name, of] of this.objects) {
      if (of !== ALL_PROPS) continue;
      for (const use of [...s.uses.of(name), ...s.uses.of('$props')]) {
        const { keys, above } = chainOf(use);
        const [up] = above;
        if (typeof keys[0] === 'string') add(keys[0], use.node);
        else if (t.isVariableDeclarator(up) && t.isObjectPattern(up.id)) up.id.properties.forEach((p) => t.isObjectProperty(p) && keyOf(p) !== null && add(keyOf(p)!, p));
        else if (t.isCallExpression(up) && s.vue(up.callee) === 'toRef' && t.isStringLiteral(up.arguments[1])) add(up.arguments[1].value, up);
        else if (t.isCallExpression(up) && s.vue(up.callee) === 'toRefs') {
          const d = above[1];
          if (t.isVariableDeclarator(d) && t.isObjectPattern(d.id)) d.id.properties.forEach((p) => t.isObjectProperty(p) && keyOf(p) !== null && add(keyOf(p)!, p));
        }
      }
    }
    const own = new Set([...declaredIn(statements), ...s.table.members.keys()]);
    for (const { node } of s.uses.inTemplate()) {
      if (own.has(node.name) || node.name.startsWith('$') || TEMPLATE_GLOBALS.has(node.name) || s.table.meaning(node.name, 'template')) continue;
      add(node.name, node);
    }
    if (!found.size) return;
    const props = new Map([...found].map(([name, at]) => [name, openProp(name, this.open, s.file, at)]));
    const [first] = found.values();
    s.report.trust('vue-prop-type', `${[...found.keys()].join(', ')} ${found.size > 1 ? 'are props' : 'is a prop'} of ${this.open.props.map((x) => x.what).join(' or ')}, whose type is not here; a switch among them is undefined in the form when nobody gives it, where Vue has false.`, first!);
    this.takeProps(props, this.propsType, null);
  }

  /** `const forwarded = useForwardPropsEmits(reactiveOmit(props, 'class'), emits)` */
  protected override handed(call: t.CallExpression, into: t.VariableDeclarator, took: () => void): Reading | null {
    const { s } = this;
    if (!t.isIdentifier(into.id)) return null;
    const { name } = into.id;
    const of = handedOn(call, this.around);
    if (!of) return null;
    // with every name known, a computed object is read as any other, and can be used as any other
    if (s.vue(call.callee) === 'computed' && !this.open.props.length && !s.uses.of(name).some((u) => t.isCallExpression(u.above[0]) && !u.template && handedOn(u.above[0], { ...this.around, named: (x) => (x === name ? of : this.around.named(x)) }))) return null;
    this.objects.set(name, of);
    this.whole.add(call);
    const members = this.membersHanded(of);
    const object: Meaning = { is: 'object', what: name, members };
    if (of.ref) {
      // a script reads it through `.value`; nothing stands for the ref itself
      s.table.mean(name, { is: 'object', what: name, members: new Map<string, Meaning>([['value', object], ['(the ref)', { is: 'lost' }]]) });
      s.table.meanInTemplate(name, object);
    } else s.table.mean(name, object);
    return {
      read: () => {
        took();
        s.report.leftOut(call);
      },
    };
  }

  private get around(): Around {
    const { s } = this;
    return {
      named: (name) => this.objects.get(name) ?? null,
      imported: (name) => {
        const found = s.files.find(s.file, name);
        return found?.in === 'package' ? found : null;
      },
      vue: (callee) => s.vue(callee),
      isEmit: (node) => s.code.meaning(node, SCRIPT)?.is === 'emit',
    };
  }

  private membersHanded(of: Handed): Map<string, Meaning> {
    const { s } = this;
    const members = new Map<string, Meaning>();
    const spread = (name: string): void => void members.set(`${OPEN_KEY}${name}`, { is: 'value', value: id(name) });
    for (const [key, m] of s.table.members) {
      if (key.startsWith(OPEN_KEY) || of.without.has(key) || (of.only && !of.only.has(key))) continue;
      if (of.given) this.onlyWhenGiven(key);
      members.set(key, m);
    }
    if (this.open.props.length && !of.only) spread(of.given ? OPEN.given : OPEN.props);
    if (!of.events) return members;
    for (const [event, prop] of s.code.events) members.set(`on${capitalize(camelize(event))}`, { is: 'plain', name: prop });
    if (this.open.events.length) spread(OPEN.events);
    return members;
  }

  /** A switch that is handed on only when a caller gave it is not false before that. */
  private onlyWhenGiven(key: string): void {
    const { s } = this;
    const prop = this.declared.get(key);
    const written = this.props.find((p) => p.name === prop?.name);
    if (!prop?.boolean || !written || !t.isBooleanLiteral(written.fallback, { value: false }) || written.fallback.loc) return;
    const byName = [...this.objects].some(([name, of]) => of === ALL_PROPS && s.uses.of(name).some((u) => chainOf(u).keys[0] === key)) || s.uses.of(key).some((u) => u.template);
    if (byName) {
      s.report.trust('vue-open-switch', `${key} is read here and handed on as well. Vue hands it on only when a caller gives it; in the form it is false then, which is taken to be the same to who gets it.`, prop.at);
      return;
    }
    written.fallback = null;
    s.table.fix(propLocal(prop.name), 'prop', { is: 'choice', of: [...parts(prop.shape), { is: 'nothing' }] });
  }

  takeProps(props: Map<string, VueProp>, type: t.TSType | null, pattern: t.Node | null): void {
    const { s } = this;
    this.propsType = type;
    this.declared = new Map([...this.declared, ...props]);
    if (t.isObjectPattern(pattern)) this.defaultsOf(pattern);
    for (const p of props.values()) {
      const present: Shape = p.fallback && p.shape.is === 'choice' ? { is: 'choice', of: parts(p.shape).filter((x) => x.is !== 'nothing') } : p.shape;
      if (s.uses.of(p.name).length && s.table.taken.has(p.name)) {
        s.report.lose('vue-name-clash', `The prop ${p.name} has the name of something else in this file, and the form has one meaning for a name; give one of them another name.`, p.at);
      }
      s.table.fix(propLocal(p.name), 'prop', p.optional && !p.fallback ? { is: 'choice', of: [...parts(present), { is: 'nothing' }] } : present);
      this.props.push(formProp(p, s.report));
      const m = this.propMeaning(p);
      s.table.members.set(p.written, m);
      s.table.meanInTemplate(p.written, m);
    }
  }

  /** `const SIZE = 'md'` of the setup may be named in a default: Vue moves such a constant out, and any other name of the setup it refuses. */
  settle(): void {
    const { s } = this;
    for (const p of this.props) if (p.fallback && [...freeNames(p.fallback)].some((name) => s.table.has(name))) p.fallback = s.code.rewrite(p.fallback, SCRIPT);
  }

  propMeaning(p: VueProp): Meaning {
    return { is: 'place', cell: { name: propLocal(p.name), kind: 'prop', write: { by: 'nobody', why: 'a prop belongs to the parent' }, deep: false }, path: [] };
  }

  takeEvents(events: FormProp[]): void {
    for (const e of events) {
      if (this.props.some((p) => p.name === e.name)) continue;
      this.props.push(e);
      this.s.table.fix(e.name, 'prop', { is: 'function', gives: () => ({ is: 'unknown' }) });
    }
  }

  /** `const { size = 'md' } = defineProps(…)`: the default is the prop's. */
  private defaultsOf(pattern: t.ObjectPattern): void {
    for (const p of pattern.properties) {
      if (!t.isObjectProperty(p) || !t.isAssignmentPattern(p.value)) continue;
      const prop = this.declared.get(keyOf(p) ?? '');
      if (!prop) continue;
      const value = p.value.right;
      this.s.report.took(p.value);
      prop.fallback = isUndefined(unwrap(value)) ? null : copy(value);
      if (isUndefined(unwrap(value))) this.s.report.leftOut(value);
      prop.optional = true;
    }
  }

  protected override attrsName(name: string): string {
    void name;
    return this.attrs();
  }

  protected override macro(vue: string, call: t.CallExpression, into: t.VariableDeclarator | null): Reading | null {
    if (!MACROS.has(vue)) return null;
    const { s } = this;
    const { report } = s;
    const took = (): void => report.took(call, call.callee);
    switch (vue) {
      case 'defineProps':
      case 'withDefaults': {
        if (into) this.bindProps(into);
        return { read: () => (took(), into && report.leftOut(into.id)) };
      }
      case 'defineEmits':
        if (into && t.isIdentifier(into.id)) s.table.mean(into.id.name, { is: 'emit' });
        return { read: took };
      case 'defineSlots':
        if (into && t.isIdentifier(into.id)) s.table.mean(into.id.name, { is: 'slots' });
        return { read: took };
      case 'defineOptions': {
        const [arg] = call.arguments;
        if (t.isObjectExpression(arg)) Object.assign(this.options, statedOptions(arg, this.context));
        return { read: took };
      }
      case 'defineExpose':
        return { read: () => (took(), this.expose(call)) };
      case 'defineModel':
        return this.model(call, into);
      default:
        return null;
    }
  }

  private bindProps(d: t.VariableDeclarator): void {
    const { s } = this;
    // what only a package names goes along wherever the props are handed on as one
    if (this.open.props.length) s.table.members.set(`${OPEN_KEY}${OPEN.props}`, { is: 'value', value: id(OPEN.props) });
    if (t.isIdentifier(d.id)) return s.table.mean(d.id.name, { is: 'object', what: 'the props', members: s.table.members });
    if (!t.isObjectPattern(d.id)) return;
    const taken = new Set<string>();
    for (const p of d.id.properties) {
      if (t.isRestElement(p)) {
        // the props nobody named here, still up to date
        const rest = new Map([...s.table.members].filter(([k]) => !taken.has(k)));
        if (t.isIdentifier(p.argument)) s.table.mean(p.argument.name, { is: 'object', what: p.argument.name, members: rest });
        continue;
      }
      const key = keyOf(p);
      const local = t.isAssignmentPattern(p.value) ? p.value.left : p.value;
      const prop = key === null ? undefined : this.declared.get(key);
      if (key !== null) taken.add(key);
      if (!prop || !t.isIdentifier(local)) {
        s.report.loseAll('vue-props-pattern', key === null || prop ? 'A prop is taken apart further here, which gives values that no longer change.' : `${key} is not among the props, so it is always undefined.`, p);
        continue;
      }
      s.table.mean(local.name, this.propMeaning(prop));
    }
  }

  /** What a parent reaches through a ref on this component. */
  expose(call: t.CallExpression): void {
    const { s } = this;
    const [arg] = call.arguments;
    const object = t.isExpression(arg) ? unwrap(arg) : null;
    if (!object) return;
    if (!t.isObjectExpression(object)) return s.report.loseAll('vue-expose', 'What is exposed here is not written out as an object.', call);
    const handle = this.elementHandle(object);
    if (handle) {
      this.forwards = handle;
      s.report.leftOut(arg);
      return;
    }
    const value = live(arg as t.Expression, s);
    // a ref shown to the parent is read anew each time
    const members = t.isObjectExpression(value) ? value : t.objectExpression([t.spreadElement(value)]);
    members.properties = members.properties.map((p) => (t.isObjectProperty(p) && this.isLive(p.value) ? getter(p) : p));
    this.forwards = 'expose';
    s.steps.push({ kind: 'expose', members, at: s.report.at(call) });
  }

  private isLive(node: t.Node): boolean {
    const n = unwrap(node);
    return t.isIdentifier(n) && ['cell', 'derived', 'prop', 'hook', 'context'].includes(this.s.table.kinds.get(n.name) ?? '');
  }

  /**
   * `{ el, focus: (options) => el.value?.focus(options), blur: … }`: an element handed to the parent, with some of its
   * own methods beside it. The parent's ref then reaches the element.
   */
  private elementHandle(object: t.ObjectExpression): string | null {
    const members = membersOf(object);
    const shown = members?.get('el');
    if (!members || !t.isObjectProperty(shown) || members.size < 2) return null;
    const m = this.s.code.meaning(shown.value, SCRIPT);
    if (m?.is !== 'ref' || m.cell.kind !== 'element' || m.cell.within) return null;
    for (const [key, x] of members) {
      if (key === 'el') continue;
      const fn = funcOf(x);
      const call = fn && resultOf(fn);
      if (!fn || !isCall(call) || !isMember(call.callee) || memberKey(call.callee) !== key) return null;
      const on = this.s.code.meaning(call.callee.object, SCRIPT);
      if (on?.is !== 'place' || on.cell !== m.cell || on.path.length) return null;
      if (call.arguments.length !== fn.params.length || !call.arguments.every((a, i) => t.isIdentifier(a) && t.isIdentifier(fn.params[i], { name: a.name }))) return null;
    }
    if (m.cell.holds === 'motion') {
      this.s.report.lose('vue-motion-instance', 'The ref on this motion element holds the component of motion-v, which has none of these methods; use its $el.', object);
    }
    return m.cell.name;
  }

  private takeModel(call: t.CallExpression): void {
    const { s } = this;
    const [first, second] = call.arguments;
    const name = t.isStringLiteral(first) ? first.value : 'modelValue';
    const given = t.isStringLiteral(first) ? second : first;
    const options = t.isExpression(given) && t.isObjectExpression(unwrap(given)) ? membersOf(unwrap(given) as t.ObjectExpression) : null;
    if (given && !options) s.report.loseAll('vue-model-options', 'The options of this model are not written out here.', given);
    const type = typeArgument(call);
    const required = options?.get('required');
    const kinds = options?.get('type');
    const shape: Shape = type ? s.shapes.ofType({ type, file: s.file }) : { is: 'unknown' };
    const boolean = parts(shape).some((p) => p.is === 'boolean') || (t.isObjectProperty(kinds) && t.isIdentifier(kinds.value, { name: 'Boolean' }));
    const written = options?.get('default');
    const optional = !(t.isObjectProperty(required) && t.isBooleanLiteral(required.value, { value: true }));
    const prop: VueProp = {
      written: camelize(name),
      name: componentProp(name),
      type,
      shape,
      optional,
      fallback: null,
      boolean,
      at: call,
    };
    if (written) prop.fallback = defaultOf(t.isObjectProperty(written) ? (written.value as t.Expression) : funcOf(written)!, false, this.context);
    // a model that is a boolean is undefined, not false, when the parent gives none: Vue declares it with that default
    this.models.set(call, { prop, written: name, call, options });
    this.takeProps(new Map([[prop.written, prop]]), this.propsType, null);
    const on = eventProp(`update:${name}`);
    const param = t.identifier('value');
    if (type) param.typeAnnotation = t.tsTypeAnnotation(type);
    this.takeEvents([{ name: on, type: t.tsFunctionType(null, [param], t.tsTypeAnnotation(t.tsVoidKeyword())), optional: true, fallback: null, markup: false, at: s.report.at(call) }]);
  }

  /**
   * `const open = defineModel('open')`. The component keeps a value of its own that follows the prop. Writing it asks the
   * parent for the new value, and changes the own one at once only when the parent does not hold it.
   */
  private model(call: t.CallExpression, into: t.VariableDeclarator | null): Reading {
    const { s } = this;
    const { report } = s;
    const model = this.models.get(call)!;
    const { prop, options } = model;
    const target = into?.id;
    const local = t.isIdentifier(target) ? target : t.isArrayPattern(target) && t.isIdentifier(target.elements[0]) ? target.elements[0] : null;
    const modifiers = t.isArrayPattern(target) ? target.elements[1] : null;
    const name = local?.name ?? prop.name;
    const kept = s.table.claim(name, 'cell', s.table.shapes.get(propLocal(prop.name)));
    const setter = s.table.claim(`set${capitalize(name)}`, 'function');
    const get = options?.get('get');
    const set = options?.get('set');
    const shown = get ? s.table.claim(`shown${capitalize(name)}`, 'derived') : kept;
    const cell: Cell = { name: shown, kind: get ? 'derived' : 'cell', write: { by: 'call', name: setter }, deep: false };
    const meaning: Meaning = { is: 'ref', cell };
    if (local) s.table.mean(local.name, meaning);
    if (t.isIdentifier(modifiers)) {
      const m = componentProp(model.written === 'modelValue' ? 'modelModifiers' : `${prop.written}Modifiers`);
      s.table.fix(m, 'prop', { is: 'object', members: null });
      this.props.push({ name: m, type: null, optional: true, fallback: t.objectExpression([]), markup: false, at: report.at(modifiers) });
      s.table.mean(modifiers.name, { is: 'plain', name: m });
    }
    return {
      read: () => {
        report.took(call, call.callee);
        if (into) report.leftOut(into.id);
        call.arguments.forEach((a) => (t.isStringLiteral(a) ? report.took(a) : undefined));
        const at = report.at(into ?? call);
        const given = (options ? unwrap(call.arguments.at(-1) as t.Expression) : null) as t.ObjectExpression | null;
        report.took(given);
        for (const [key, m] of options ?? []) {
          report.took(m, m.key);
          if (key === 'default' || key === 'get' || key === 'set') continue;
          if (['type', 'required', 'validator'].includes(key)) report.leftOut(m);
          else if (key !== 'local') report.loseAll('vue-model-options', `defineModel has no option called ${key}.`, m);
        }
        const now = id(propLocal(prop.name));
        const on = eventProp(`update:${model.written}`);
        s.steps.push({ kind: 'cell', name: kept, init: now, lazy: false, type: prop.type, at });
        s.steps.push({ kind: 'effect', when: 'before-update', deps: [copy(now)], body: t.blockStatement([statement(writeCell(kept, copy(now)))]), at });
        const shape = (fn: t.ObjectProperty | t.ObjectMethod | undefined, value: t.Expression): t.Expression => {
          const f = fn && funcOf(fn);
          if (!fn || !f) return value;
          report.took(fn, t.isObjectMethod(fn) ? fn.body : null);
          return t.callExpression(s.code.rewrite(copy(f), SCRIPT), [value]);
        };
        if (get) s.steps.push({ kind: 'derived', name: shown, value: shape(get, id(kept)), memo: true, type: null, at });
        const next = t.identifier('next');
        const body: t.Statement[] = [];
        let sent: t.Expression = id('next');
        if (set) {
          body.push(t.variableDeclaration('const', [t.variableDeclarator(id('sent'), shape(set, id('next')))]));
          sent = id('sent');
        }
        const is = (a: t.Expression, b: t.Expression): t.Expression => t.callExpression(t.memberExpression(t.identifier('Object'), t.identifier('is')), [a, b]);
        body.push(t.ifStatement(is(copy(sent), latestOf(kept)), t.returnStatement()));
        // the parent holds the value when it gives both the prop and a listener
        const held = t.logicalExpression('&&', t.binaryExpression('!==', asGiven(now.name), id('undefined')), id(on));
        body.push(t.ifStatement(t.unaryExpression('!', t.parenthesizedExpression(held)), statement(writeCell(kept, id('next')))));
        body.push(statement(t.optionalCallExpression(id(on), [copy(sent)], true)));
        s.steps.push({ kind: 'function', name: setter, node: t.arrowFunctionExpression([next], t.blockStatement(body)), at });
        report.trust('vue-model-held', `The parent is taken to hold ${prop.name} when it gives a value for it; Vue also counts a value given as undefined.`, call);
      },
    };
  }
}

/** The macro calls of a setup, with what their value goes to. */
function* macrosIn(statements: t.Statement[], s: Site): Generator<{ call: t.CallExpression; pattern: t.Node | null }> {
  const macro = (node: t.Node | null | undefined): t.CallExpression | null => {
    const n = node ? unwrap(node) : null;
    return t.isCallExpression(n) && MACROS.has(s.vue(n.callee) ?? '') ? n : null;
  };
  for (const x of statements) {
    if (t.isExpressionStatement(x)) {
      const call = macro(x.expression);
      if (call) yield { call, pattern: null };
    } else if (t.isVariableDeclaration(x)) {
      for (const d of x.declarations) {
        const call = macro(d.init);
        if (call) yield { call, pattern: d.id };
      }
    }
  }
}

function getter(p: t.ObjectProperty): t.ObjectMethod {
  return t.objectMethod('get', p.key as t.Identifier, [], t.blockStatement([t.returnStatement(p.value as t.Expression)]));
}

