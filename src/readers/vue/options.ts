import * as t from '@babel/types';
import { allNames, copy, renameFree } from '../../form/rename.js';
import { inScope, namesOf, unwrap } from '../../form/scope.js';
import { walkCode } from '../../form/walk.js';
import type { Report } from './report.js';
import { funcOf, id, isFunc, isMember, keyOf, member, memberKey, membersOf, standsAt, statement, type Func } from '../../form/live/tree.js';
import { VUE_NAME } from './vue-names.js';

type Member = t.ObjectProperty | t.ObjectMethod;

/** A component written with options, as the setup code that does the same. */
export interface AsSetup {
  statements: t.Statement[];
  /** what a name of the template stands for: a variable of `statements` */
  template: Map<string, string>;
  /** the components it may use, by the name their tag has, with the variable that holds each */
  components: Map<string, string>;
  /** the function that draws it, for a component without a template */
  render: Func | null;
}

/** Variables made for what an option declares have a name no code can write, so no name in a method can hide them. */
const own = (name: string): string => `this.${name}`;

/** The hooks, in the order Vue documents them, and the function of the composition API each is the same as. */
const HOOKS: Record<string, string> = {
  beforeMount: 'onBeforeMount',
  mounted: 'onMounted',
  beforeUpdate: 'onBeforeUpdate',
  updated: 'onUpdated',
  beforeUnmount: 'onBeforeUnmount',
  unmounted: 'onUnmounted',
  activated: 'onActivated',
  deactivated: 'onDeactivated',
  errorCaptured: 'onErrorCaptured',
  serverPrefetch: 'onServerPrefetch',
  renderTracked: 'onRenderTracked',
  renderTriggered: 'onRenderTriggered',
};
/** What a component says about itself and not about what it does. */
const SAID = new Set(['name', 'inheritAttrs', 'components', 'directives', 'props', 'emits', 'data', 'computed', 'methods', 'watch', 'provide', 'inject', 'expose', 'setup', 'render', 'created', 'beforeCreate', 'compatConfig', 'slots']);
/** Options of Vue 2 that Vue 3 no longer looks at. */
const GONE = new Set(['beforeDestroy', 'destroyed', 'filters', 'functional', 'model']);
const INSTANCE = new Set(['$el', '$parent', '$root', '$options', '$data', '$watch', '$forceUpdate', '$host']);

const vue = (name: string): t.Identifier => id(`${VUE_NAME}${name}`);
const call = (name: string, ...args: t.Expression[]): t.CallExpression => t.callExpression(vue(name), args);
const declare = (name: string, init: t.Expression, at?: t.Node, kind: 'const' | 'let' = 'const'): t.VariableDeclaration => standsAt(t.variableDeclaration(kind, [standsAt(t.variableDeclarator(id(name), init), at)]), at);

/** The options of a component a plain script exports, or null when it exports none. */
export function optionsOf(statements: t.Statement[], isVue: (callee: t.Node) => string | null): { statement: t.ExportDefaultDeclaration; options: t.ObjectExpression; around: t.Node[] } | null {
  const found = statements.find((s): s is t.ExportDefaultDeclaration => t.isExportDefaultDeclaration(s));
  if (!found) return null;
  const around: t.Node[] = [found.declaration];
  let node = t.isExpression(found.declaration) ? unwrap(found.declaration) : null;
  if (t.isCallExpression(node) && isVue(node.callee) === 'defineComponent' && node.arguments.length === 1 && t.isExpression(node.arguments[0])) {
    around.push(node, node.callee, node.arguments[0]);
    node = unwrap(node.arguments[0]);
  }
  return t.isObjectExpression(node) ? { statement: found, options: node, around: [...around, node] } : null;
}

/**
 * Writes the options of a component as setup code, by what Vue's guide says each option is: `data` gives refs, `computed`
 * computeds, a hook is the function of its name, and `this.count` is `count.value`. The setup reader does the rest, so
 * both ways to write a component have one meaning.
 */
export class OptionsAsSetup {
  private readonly out: AsSetup = { statements: [], template: new Map(), components: new Map(), render: null };
  /** what `this.name` stands for */
  private readonly members = new Map<string, (at: t.Node) => t.Expression>();
  private readonly fields = new Set<string>();
  /** `$attrs` and `$slots`, when the script reads them */
  private readonly used = new Set<string>();

  constructor(
    private readonly report: Report,
    /** names of the file outside the component */
    private readonly outer: ReadonlySet<string>,
  ) {}

  read(options: t.ObjectExpression): AsSetup {
    const { report, out } = this;
    const all = new Map<string, Member>();
    for (const p of options.properties) {
      const key = t.isSpreadElement(p) ? null : keyOf(p);
      if (key === null || t.isSpreadElement(p)) report.loseAll('vue-option', 'Some options are not written out here, so what the component does cannot be told.', p);
      else if (GONE.has(key)) report.loseAll('vue-old-option', `The option ${key} is from Vue 2, and Vue 3 does not look at it.`, p);
      else if (!SAID.has(key) && !(key in HOOKS)) report.loseAll('vue-option', `The option ${key} brings in something that is not read here.`, p);
      else {
        report.took(p, p.key);
        all.set(key, p);
      }
    }
    const value = (key: string): t.Expression | null => {
      const m = all.get(key);
      return !m ? null : t.isObjectProperty(m) ? (m.value as t.Expression) : funcOf(m);
    };
    const object = (key: string): Map<string, Member> => this.objectOf(key, value(key));

    // the names first: any function may use any of them
    this.declareProps(value('props'));
    const injected = this.declareInject(value('inject'));
    const setup = this.setup(value('setup'));
    const data = this.data(value('data'));
    const computed = object('computed');
    const methods = object('methods');
    for (const name of computed.keys()) this.ref(name);
    for (const name of methods.keys()) this.plain(name);
    for (const [key, m] of all) if (!['props', 'emits', 'components', 'inject'].includes(key)) this.findFields(m);

    const said = ['name', 'inheritAttrs'].flatMap((k) => (all.has(k) ? [all.get(k)!] : []));
    if (said.length) out.statements.push(statement(call('defineOptions', t.objectExpression(said))));
    const emits = value('emits');
    out.statements.push(declare(own('$emit'), call('defineEmits', ...(emits ? [emits] : []))));
    out.statements.push(...injected);
    for (const name of this.fields) out.statements.push(standsAt(t.variableDeclaration('let', [t.variableDeclarator(id(own(name)))]), null));
    for (const m of [all.get('beforeCreate')]) if (m) this.hook('onBeforeMount', m);
    out.statements.push(...setup);
    for (const [name, m] of methods) this.method(name, m);
    out.statements.push(...data);
    for (const [name, m] of computed) this.computed(name, m);
    for (const [key, m] of object('watch')) this.watch(key, m);
    this.provide(value('provide'));
    for (const m of [all.get('created')]) if (m) this.hook('onBeforeMount', m);
    for (const [key, hook] of Object.entries(HOOKS)) if (all.has(key)) this.hook(hook, all.get(key)!);
    this.expose(value('expose'));
    this.render(value('render'));
    out.statements = this.withRefs(out.statements);
    for (const [name, made] of [['$attrs', 'useAttrs'], ['$slots', 'useSlots']] as const) if (this.used.has(name)) out.statements.unshift(declare(own(name), call(made)));
    this.components(object('components'));
    // a directive is reported where it is used
    report.leftOut(value('directives'));
    report.leftOut(value('compatConfig'));
    report.leftOut(value('slots'));
    return out;
  }

  // The names.

  private objectOf(key: string, value: t.Expression | null): Map<string, Member> {
    if (!value) return new Map();
    const node = unwrap(value);
    if (!t.isObjectExpression(node)) {
      this.report.loseAll('vue-option', `The option ${key} is not written out here.`, value);
      return new Map();
    }
    this.report.took(value, node);
    const out = new Map<string, Member>();
    for (const p of node.properties) {
      const name = t.isSpreadElement(p) ? null : keyOf(p);
      if (name === null || t.isSpreadElement(p)) this.report.loseAll('vue-option-spread', `Something is spread into ${key} here (a store's helper, a mixin), and what it brings cannot be told.`, p);
      else {
        this.report.took(p, p.key);
        out.set(name, p);
      }
    }
    return out;
  }

  private ref(name: string): void {
    this.members.set(name, (at) => member(id(own(name), at), 'value'));
    this.out.template.set(name, own(name));
  }

  private plain(name: string, variable = own(name)): void {
    this.members.set(name, (at) => id(variable, at));
    this.out.template.set(name, variable);
  }

  private declareProps(props: t.Expression | null): void {
    this.out.statements.push(declare(own('$props'), call('defineProps', ...(props ? [props] : []))));
    const node = props && unwrap(props);
    const names = t.isArrayExpression(node)
      ? node.elements.flatMap((e) => (t.isStringLiteral(e) ? [e.value] : []))
      : t.isObjectExpression(node)
        ? node.properties.flatMap((p) => (t.isSpreadElement(p) ? [] : [keyOf(p) ?? '']))
        : [];
    for (const n of names) {
      const name = n.replace(/-(\w)/g, (_, c: string) => c.toUpperCase());
      this.members.set(name, (at) => member(id(own('$props'), at), name));
    }
  }

  /** `inject: ['theme']` or `inject: { colours: { from: 'theme', default: 'light' } }` */
  private declareInject(inject: t.Expression | null): t.Statement[] {
    if (!inject) return [];
    const { report } = this;
    const node = unwrap(inject);
    const out: t.Statement[] = [];
    const add = (name: string, args: t.Expression[], at: t.Node): void => {
      this.plain(name);
      out.push(declare(own(name), standsAt(call('inject', ...args), at), at));
    };
    if (t.isArrayExpression(node)) {
      report.took(inject, node);
      for (const e of node.elements) {
        if (t.isStringLiteral(e)) add(e.value, [e], e);
        else if (e) report.loseAll('vue-inject-key', 'What is injected here has no name written out.', e);
      }
      return out;
    }
    for (const [name, m] of this.objectOf('inject', inject)) {
      const value = t.isObjectProperty(m) ? unwrap(m.value as t.Expression) : null;
      const how = t.isObjectExpression(value) ? membersOf(value) : null;
      if (!value || (t.isObjectExpression(value) && !how)) {
        report.loseAll('vue-inject-key', 'What is injected here is not written out.', m);
        continue;
      }
      report.took(value);
      how?.forEach((x) => report.took(x, x.key));
      const given = (key: string): t.Expression | null => {
        const x = how?.get(key);
        return !x ? null : t.isObjectProperty(x) ? (x.value as t.Expression) : funcOf(x);
      };
      const fallback = given('default');
      const key = how ? (given('from') ?? t.stringLiteral(name)) : value;
      add(name, [key, ...(fallback ? [fallback] : []), ...(isFunc(fallback) ? [t.booleanLiteral(true)] : [])], m);
    }
    return out;
  }

  /** `data() { return { open: false } }`: a ref for each field. */
  private data(data: t.Expression | null): t.Statement[] {
    if (!data) return [];
    const { report } = this;
    const lose = (why: string): t.Statement[] => {
      report.loseAll('vue-data', why, data);
      return [];
    };
    const fn = unwrap(data);
    if (!isFunc(fn)) return lose('data must be a function here, so that each component has values of its own.');
    if (fn.async) return lose('data cannot wait for anything.');
    const body = t.isBlockStatement(fn.body) ? fn.body.body : [t.returnStatement(fn.body)];
    const last = body.at(-1);
    const object = t.isReturnStatement(last) && last.argument ? unwrap(last.argument) : null;
    const fields = t.isObjectExpression(object) ? membersOf(object) : null;
    if (!object || !fields) return lose('The fields that data gives are not written out as one object at its end.');
    if ([...fields.keys()].some((k) => /^[$_]/.test(k))) return lose('A field of data that starts with $ or _ is not reached through this.');
    const before = body.slice(0, -1);
    const local = before.flatMap((s) => (t.isVariableDeclaration(s) ? s.declarations.flatMap((d) => namesOf(d.id)) : t.isFunctionDeclaration(s) && s.id ? [s.id.name] : []));
    if (local.some((n) => this.outer.has(n))) return lose('A name inside data hides one of the file; give it another.');
    report.took(data, fn, fn.body, last, last && t.isReturnStatement(last) ? last.argument : null, object);
    const [param] = fn.params;
    for (const name of fields.keys()) this.ref(name);
    const inFunction = (s: t.Statement): t.Statement => this.inside(s, param);
    return [
      ...before.map(inFunction),
      ...[...fields].map(([name, m]) => {
        report.took(m, m.key);
        const value = t.isObjectProperty(m) ? (m.value as t.Expression) : funcOf(m)!;
        return declare(own(name), standsAt(call('ref', this.inside(value, param)), value), m);
      }),
    ];
  }

  /** `setup(props, { emit }) { …; return { open, toggle } }` */
  private setup(setup: t.Expression | null): t.Statement[] {
    if (!setup) return [];
    const { report } = this;
    const lose = (code: string, why: string, at: t.Node = setup): t.Statement[] => {
      report.loseAll(code, why, at);
      return [];
    };
    const fn = unwrap(setup);
    if (!isFunc(fn)) return lose('vue-option', 'setup is not written out here.');
    if (fn.async) return lose('vue-async-setup', 'The setup waits here, so the component shows only when that is done (Suspense); the form has components that show at once.');
    const body = t.isBlockStatement(fn.body) ? fn.body.body : [t.returnStatement(fn.body)];
    const last = body.at(-1);
    const result = t.isReturnStatement(last) && last.argument ? unwrap(last.argument) : null;
    const draws = isFunc(result) ? copy(result) : null;
    if (result && !draws && !t.isObjectExpression(result)) return lose('vue-setup-result', 'What setup gives to the template is not written out as an object.', result);
    report.took(setup, fn, fn.body, last, last && t.isReturnStatement(last) ? last.argument : null, result);

    const [props, context] = fn.params;
    const start: t.Statement[] = [];
    if (props) start.push(standsAt(t.variableDeclaration('const', [standsAt(t.variableDeclarator(props as t.LVal & t.Identifier, id(own('$props'))), props)]), props));
    const renamed = new Map<string, string>([['emit', own('$emit')], ['attrs', own('$attrs')], ['slots', own('$slots')], ['expose', `${VUE_NAME}defineExpose`]]);
    let inner = t.blockStatement(t.isReturnStatement(last) ? body.slice(0, -1) : body);
    const values = t.isObjectExpression(result) ? copy(result) : t.objectExpression([]);
    const both = (from: string, to: string): void => {
      this.used.add(to.slice(own('').length));
      inner = renameFree(inner, from, to);
      renameFree(values, from, to);
      if (draws) renameFree(draws, from, to);
    };
    if (t.isObjectPattern(context)) {
      report.leftOut(context);
      for (const p of context.properties) {
        const key = t.isObjectProperty(p) ? keyOf(p) : null;
        const to = key === null ? undefined : renamed.get(key);
        if (!to || !t.isObjectProperty(p) || !t.isIdentifier(p.value)) return lose('vue-setup-context', 'What setup is given is taken apart here in a way that is not read; take attrs, slots, emit and expose by name.', context);
        both(p.value.name, to);
      }
    } else if (t.isIdentifier(context)) {
      report.leftOut(context);
      const { name } = context;
      const turn = (root: t.Node): void =>
        void walkCode(root, {
          enter: (node, place) => {
            if (!isMember(node) || !t.isIdentifier(node.object, { name }) || inScope(place.scope, name)) return;
            const to = renamed.get(memberKey(node) ?? '');
            if (!to) return;
            report.took(node, node.object, node.property);
            this.used.add(memberKey(node) === 'attrs' ? '$attrs' : memberKey(node) === 'slots' ? '$slots' : '');
            place.replace(id(to, node));
          },
        });
      turn(inner);
      turn(values);
      if (draws) turn(draws);
      if (allNames(inner, ...(draws ? [draws] : [])).has(name)) return lose('vue-setup-context', 'What setup is given is handed on here as a whole; use attrs, slots, emit and expose by name.', context);
    }
    this.out.render = draws;
    const statements = inner.body;
    const refs = new Set(statements.flatMap((s) => (t.isVariableDeclaration(s) ? s.declarations.flatMap((d) => (t.isIdentifier(d.id) && isRefCall(d.init) ? [d.id.name] : [])) : [])));
    for (const p of values.properties) {
      if (t.isSpreadElement(p)) {
        lose('vue-setup-result', 'Values are spread into what setup gives to the template, so its names cannot be told; name them one by one.', p);
        continue;
      }
      const key = keyOf(p);
      if (key === null) {
        lose('vue-setup-result', 'A name that setup gives to the template is not written out.', p);
        continue;
      }
      report.took(p, p.key);
      const value = t.isObjectProperty(p) ? unwrap(p.value as t.Expression) : funcOf(p)!;
      if (t.isIdentifier(value)) {
        report.took(value);
        this.out.template.set(key, value.name);
        // through `this` a ref is seen as its value
        this.members.set(key, (at) => (refs.has(value.name) ? member(id(value.name, at), 'value') : standsAt(call('unref', id(value.name)), at)));
      } else {
        statements.push(declare(own(key), value, p));
        this.plain(key);
      }
    }
    return [...start, ...statements];
  }

  /** `this.timer = setTimeout(…)`: a field nobody declared, which Vue keeps and does not follow. */
  private findFields(m: Member): void {
    t.traverseFast(m, (n) => {
      if (!t.isAssignmentExpression(n) || !t.isMemberExpression(n.left) || !t.isThisExpression(n.left.object)) return;
      const key = memberKey(n.left);
      if (key === null || key.startsWith('$') || this.members.has(key)) return;
      this.fields.add(key);
      this.plain(key);
    });
  }

  // What the options do.

  private method(name: string, m: Member): void {
    const fn = funcOf(m);
    if (!fn) return this.report.loseAll('vue-method', `The method ${name} is made by calling something (a debounce, a helper), once for all components of this kind; make it in setup or created.`, m);
    this.out.statements.push(declare(own(name), this.func(fn), m));
  }

  private computed(name: string, m: Member): void {
    const fn = funcOf(m);
    const value = t.isObjectProperty(m) ? unwrap(m.value as t.Expression) : null;
    if (fn) return void this.out.statements.push(declare(own(name), standsAt(call('computed', this.func(fn, true)), fn), m));
    const parts = t.isObjectExpression(value) ? membersOf(value) : null;
    if (!parts) return this.report.loseAll('vue-computed-shape', `The computed ${name} is made by calling something, so what it follows cannot be told.`, m);
    this.report.took(value);
    const members = [...parts].map(([key, x]) => {
      this.report.took(x, x.key);
      const f = funcOf(x);
      return t.objectProperty(t.identifier(key), f ? this.func(f) : (x as t.ObjectProperty).value);
    });
    this.out.statements.push(declare(own(name), call('computed', t.objectExpression(members)), m));
  }

  /** `watch: { 'user.name': 'load', open: { handler() {}, immediate: true } }` */
  private watch(key: string, m: Member): void {
    const { report } = this;
    const [first, ...rest] = key.split('.');
    const at = m.key;
    const source = rest.reduce<t.Expression>((o, k) => t.optionalMemberExpression(o, t.identifier(k), false, true), this.members.get(first!)?.(at) ?? this.unknown(first!, at));
    const add = (given: t.Expression, options: t.Expression[]): void => {
      const node = unwrap(given);
      const handler = isFunc(node) ? this.func(node) : t.isStringLiteral(node) ? (this.members.get(node.value)?.(node) ?? null) : null;
      if (!handler) return report.loseAll('vue-watch-callback', 'What this watcher runs is not written here and is not one of the methods.', given);
      report.took(given, node);
      this.out.statements.push(statement(standsAt(call('watch', t.arrowFunctionExpression([], copy(source)), handler, ...options), m)));
    };
    const one = (given: t.Expression): void => {
      const node = unwrap(given);
      if (t.isArrayExpression(node)) {
        report.took(given, node);
        node.elements.forEach((e) => t.isExpression(e) && one(e));
      } else if (t.isObjectExpression(node)) {
        const parts = membersOf(node);
        const handler = parts?.get('handler');
        if (!parts || !handler) return report.loseAll('vue-watch-options', 'What this watcher runs is not written out.', given);
        report.took(given, node, handler, handler.key);
        const options = t.objectExpression([...parts].filter(([k]) => k !== 'handler').map(([, x]) => x));
        add(t.isObjectProperty(handler) ? (handler.value as t.Expression) : funcOf(handler)!, options.properties.length ? [options] : []);
      } else add(given, []);
    };
    one(t.isObjectProperty(m) ? (m.value as t.Expression) : funcOf(m)!);
  }

  private hook(name: string, m: Member): void {
    const fn = funcOf(m);
    if (!fn) return this.report.loseAll('vue-lifecycle', 'What runs here is not written out as a function.', m);
    this.out.statements.push(statement(standsAt(call(name, this.func(fn)), m)));
  }

  /** `provide: { a: 1 }` or `provide() { return { theme: this.theme } }` */
  private provide(provide: t.Expression | null): void {
    if (!provide) return;
    const { report } = this;
    let node = unwrap(provide);
    if (isFunc(node)) {
      const result = t.isBlockStatement(node.body) ? (node.body.body.length === 1 && t.isReturnStatement(node.body.body[0]) ? node.body.body[0] : null) : t.returnStatement(node.body);
      if (!result?.argument) return report.loseAll('vue-provide-key', 'What is provided here is worked out in several steps; give it back as one object.', provide);
      report.took(provide, node, node.body, result, result.argument);
      node = this.inside(unwrap(result.argument), node.params[0]);
    }
    if (!t.isObjectExpression(node)) return report.loseAll('vue-provide-key', 'What is provided here is not written out as one object.', provide);
    report.took(node);
    for (const p of node.properties) {
      if (!t.isObjectProperty(p) || (p.computed ? !t.isExpression(p.key) : keyOf(p) === null)) {
        report.loseAll('vue-provide-key', 'What is provided here is not written out by name.', p);
        continue;
      }
      report.took(p, p.key);
      const key = p.computed ? (p.key as t.Expression) : t.stringLiteral(keyOf(p)!);
      this.out.statements.push(statement(standsAt(call('provide', key, p.value as t.Expression), p)));
    }
  }

  private expose(expose: t.Expression | null): void {
    if (!expose) return;
    const node = unwrap(expose);
    const names = t.isArrayExpression(node) ? node.elements.map((e) => (t.isStringLiteral(e) ? e : null)) : [null];
    if (names.some((n) => !n)) return this.report.loseAll('vue-expose', 'What is exposed here is not written out by name.', expose);
    this.report.took(expose, node, ...names);
    const members = names.map((n) => t.objectProperty(t.identifier(n!.value), this.members.get(n!.value)?.(n!) ?? this.unknown(n!.value, n!)));
    if (members.length) this.out.statements.push(statement(call('defineExpose', t.objectExpression(members))));
  }

  /** `render() { return h('div', this.label) }` */
  private render(render: t.Expression | null): void {
    if (!render) return;
    const fn = unwrap(render);
    if (!isFunc(fn) || this.out.render) return this.report.loseAll('vue-render-function', 'What draws this component is not one function written out here.', render);
    this.report.took(render, fn);
    this.out.render = this.func(fn, true);
  }

  private components(components: Map<string, Member>): void {
    for (const [name, m] of components) {
      const value = t.isObjectProperty(m) ? unwrap(m.value as t.Expression) : null;
      if (!t.isIdentifier(value)) {
        this.report.loseAll('vue-component-made', `The component ${name} is made here and not imported, so what it is cannot be told.`, m);
        continue;
      }
      this.report.took(value);
      this.out.components.set(name, value.name);
    }
  }

  // `this`.

  /** A function of an option, with what it reads through `this` named. */
  private func(fn: Func, instance = false): Func {
    const [param] = fn.params;
    const alone = instance && param ? standsAt({ ...fn, params: fn.params.slice(1) }, fn) : fn;
    return this.inside(alone, instance ? param : undefined, true);
  }

  /** `node` with `this.count` as `count.value`. `instance`: a parameter that is the component too (`(vm) => vm.count`). */
  private inside<N extends t.Node>(node: N, instance?: t.Node, isFunction = false): N {
    const { report } = this;
    const root = copy(node);
    const names = new Set<string>();
    if (t.isIdentifier(instance)) {
      report.took(instance);
      names.add(instance.name);
    }
    // `const vm = this`
    t.traverseFast(root, (n) => {
      if (!t.isVariableDeclaration(n) || n.kind === 'var') return;
      n.declarations = n.declarations.filter((d) => {
        if (!t.isIdentifier(d.id) || !t.isThisExpression(d.init)) return true;
        report.leftOut(d);
        names.add(d.id.name);
        return false;
      });
      if (!n.declarations.length) report.took(n);
    });
    let depth = isFunction && !t.isArrowFunctionExpression(root) ? -1 : 0;
    const isThis = (n: t.Node): boolean => (t.isThisExpression(n) && depth === 0) || (t.isIdentifier(n) && names.has(n.name));
    const own = (n: t.Node): boolean => t.isFunction(n) && !t.isArrowFunctionExpression(n);
    const done = walkCode(root, {
      enter: (n, place) => {
        if (own(n)) depth++;
        if (t.isBlockStatement(n)) n.body = n.body.filter((s) => !t.isVariableDeclaration(s) || s.declarations.length).map((s) => (t.isVariableDeclaration(s) ? this.takenApart(s, isThis) : s));
        if (isMember(n) && isThis(n.object)) {
          const to = this.memberOf(n);
          if (to) place.replace(to);
          return;
        }
        // methods are bound to the component already: `this.onKey.bind(this)`
        if (t.isCallExpression(n) && isMember(n.callee) && memberKey(n.callee) === 'bind' && n.arguments.length === 1 && isThis(n.arguments[0]!) && isMember(n.callee.object) && isThis(n.callee.object.object)) {
          report.took(n, n.callee, n.callee.property, n.arguments[0]);
          const to = this.memberOf(n.callee.object);
          if (to) place.replace(to);
        } else if (isThis(n)) report.loseAll('vue-this', 'The component itself is handed on here; the form has what it holds by name.', n);
      },
      leave: (n) => {
        if (own(n)) depth--;
      },
    });
    return done;
  }

  /** `const { a, b: c } = this` as one constant for each. */
  private takenApart(s: t.VariableDeclaration, isThis: (n: t.Node) => boolean): t.VariableDeclaration {
    const { report } = this;
    s.declarations = s.declarations.flatMap((d) => {
      if (!d.init || !t.isObjectPattern(d.id) || !isThis(d.init)) return [d];
      if (!d.id.properties.every((p) => t.isObjectProperty(p) && keyOf(p) !== null && t.isIdentifier(p.value))) return [d];
      report.took(d, d.id, d.init);
      return d.id.properties.map((p) => {
        const { value } = p as t.ObjectProperty;
        report.took(p, (p as t.ObjectProperty).key);
        return standsAt(t.variableDeclarator(value as t.Identifier, t.memberExpression(t.thisExpression(), t.identifier(keyOf(p as t.ObjectProperty)!))), p);
      });
    });
    return s;
  }

  /** What `this.x` is. */
  private memberOf(n: t.MemberExpression | t.OptionalMemberExpression): t.Expression | null {
    const { report } = this;
    const key = memberKey(n);
    if (key === null) {
      report.loseAll('vue-unknown-member', 'A member of the component is read by a name worked out while it runs, so what it is cannot be told.', n);
      return null;
    }
    report.took(n, n.object, n.property);
    if (key === '$nextTick') return standsAt(vue('nextTick'), n);
    if (key === '$emit' || key === '$attrs' || key === '$slots' || key === '$props' || key === '$refs') {
      this.used.add(key);
      return id(own(key), n);
    }
    const known = this.members.get(key);
    return known ? standsAt(known(n), n) : this.unknown(key, n);
  }

  private unknown(key: string, at: t.Node): t.Expression {
    const why = INSTANCE.has(key) ? `this.${key} reaches into the component as Vue keeps it, which the form has no place for.` : `${key} is not declared by this component; a plugin or a mixin may add it, and what it is cannot be told here.`;
    this.report.loseAll('vue-unknown-member', why, at);
    return id('undefined');
  }

  /** `this.$refs.panel`: the ref the template fills under that name. */
  private withRefs(statements: t.Statement[]): t.Statement[] {
    const names = new Set<string>();
    const done = statements.map((s) =>
      walkCode(s, {
        enter: (n, place) => {
          if (!isMember(n) || !t.isIdentifier(n.object, { name: own('$refs') })) return;
          const key = memberKey(n);
          if (key === null) return void this.report.loseAll('vue-unknown-member', 'A template ref is read by a name worked out while it runs.', n);
          this.report.took(n, n.property);
          names.add(key);
          place.replace(standsAt(member(id(own(`$refs.${key}`), n), 'value'), n));
        },
      }),
    );
    return [...[...names].map((name) => declare(own(`$refs.${name}`), call('useTemplateRef', t.stringLiteral(name)))), ...done];
  }
}

/** Whether a call gives a ref, which the template and `this` see through. */
function isRefCall(init: t.Node | null | undefined): boolean {
  const n = init ? unwrap(init) : null;
  const name = t.isCallExpression(n) ? (t.isIdentifier(n.callee) ? n.callee.name : isMember(n.callee) ? memberKey(n.callee) : null) : null;
  return name !== null && /^(?:ref|shallowRef|computed|toRef|customRef|useTemplateRef)$/.test(name);
}
