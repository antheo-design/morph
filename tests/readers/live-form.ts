import * as t from '@babel/types';
import { asNeutral } from '../../src/form/calls.js';
import { asLatest, asWrite, propLocal } from '../../src/form/names.js';
import { copy } from '../../src/form/rename.js';
import type { FormAttr, FormComponent, FormEvent, FormHook, FormNode, FormStep, FormUnit, NameKind } from '../../src/form/types.js';
import { walkCode, walkNode, type CodeVisitor } from '../../src/form/walk.js';

/**
 * A form whose names are read as they are at that moment, as one that `rebuild` can print: every step becomes a call to
 * live-runtime.ts, every read of a name a question to it, and every element one with the DOM's own events.
 */
export function onReact(unit: FormUnit): FormUnit {
  const made = copy(unit);
  const live = new ToLive(new Set([...made.hooks.map((h) => h.name), ...made.imports.filter((i) => i.from.startsWith('.') && /^use[A-Z]/.test(i.imported)).map((i) => i.local)]));
  return {
    ...made,
    reads: 'snapshot',
    imports: [...made.imports, { from: '$live', imported: '*', local: '$live', typeOnly: false }],
    contexts: [],
    module: [
      ...made.contexts.map((c) => {
        const own = t.variableDeclaration('const', [t.variableDeclarator(t.identifier(c.name), runtime('contextOf', t.stringLiteral(c.name), c.fallback ?? t.identifier('undefined')))]);
        return placed(c.exported ? t.exportNamedDeclaration(own) : own, 0);
      }),
      ...made.module.map((s) => live.outside(s)),
    ],
    // a copy keeps no maps
    components: made.components.map((c, i) => live.component({ ...c, names: unit.components[i]!.names })),
    hooks: made.hooks.map((h, i) => live.hook({ ...h, names: unit.hooks[i]!.names })),
  };
}

const placed = <T extends t.Node>(node: T, line: number): T => Object.assign(node, { loc: { start: { line, column: 0, index: 0 }, end: { line, column: 0, index: 0 }, filename: '', identifierName: undefined } });
const at = (object: string, name: string): t.MemberExpression => t.memberExpression(t.identifier(object), t.identifier(name));
const runtime = (name: string, ...args: t.Expression[]): t.CallExpression => t.callExpression(at('$live', name), args);
const own = (name: string, ...args: t.Expression[]): t.CallExpression => t.callExpression(at('$l', name), args);
const thunk = (body: t.Expression | t.BlockStatement): t.ArrowFunctionExpression => t.arrowFunctionExpression([], body);
const text = (s: string): t.StringLiteral => t.stringLiteral(s);
const texts = (all: string[]): t.ArrayExpression => t.arrayExpression(all.map(text));
const START = t.variableDeclaration('const', [t.variableDeclarator(t.identifier('$l'), runtime('useLive'))]);
const NEUTRAL = ['text', 'class', 'style', 'merge', 'items', 'looseEqual', 'looseNumber', 'composing', 'afterView'] as const;
/** Refs keep one box for the life of the component, so a closure of any render reads the same one. */
const STAYS = new Set<NameKind>(['element', 'box', 'id']);

class ToLive {
  private names: ReadonlyMap<string, NameKind> = new Map();

  constructor(private readonly ownHooks: ReadonlySet<string>) {}

  component(c: FormComponent): FormComponent {
    this.names = c.names;
    const rest = c.rest ?? (c.fallthrough ? '$attrs' : null);
    const steps: FormStep[] = [
      this.plain(START, c.at),
      ...c.props.map((p) => this.plain(own('given', text(propLocal(p.name)), t.identifier(propLocal(p.name))), c.at)),
      ...(rest ? [this.plain(own('given', text(rest), t.identifier(rest)), c.at)] : []),
      ...c.steps.map((s) => this.step(s)),
    ];
    const view = this.node(c.view);
    return { ...c, rest, steps, view: c.fallthrough ? takesRest(view, runtime('$merge', t.identifier(rest!))) : view };
  }

  hook(h: FormHook): FormHook {
    this.names = h.names;
    const taken = [...h.names].filter(([, kind]) => kind === 'prop').map(([name]) => name);
    const pattern = t.arrayPattern(h.params.map(untyped) as t.ArrayPattern['elements']);
    const args = t.callExpression(at('$whole', 'map'), [at('$live', 'open')]);
    const steps: FormStep[] = [this.plain(START, h.at), this.plain(own('received', texts(taken), t.identifier('$args'), apart(pattern, taken, args)), h.at), ...h.steps.map((s) => this.step(s))];
    return { ...h, params: [t.restElement(t.identifier('$args'))], steps, returns: h.returns ? own('provided', thunk(this.code(h.returns))) : null };
  }

  /** Module code: no name of it is live, only the neutral calls are asked of the runtime. */
  outside(s: t.Statement): t.Statement {
    this.names = new Map();
    return this.code(s);
  }

  /** How many first values were met in expressions: what a hook gives is worked out again later, out of the order of the steps. */
  private firsts = 0;

  private plain(code: t.Expression | t.Statement, place: FormStep['at']): FormStep {
    return { kind: 'run', statements: [t.isExpression(code) ? t.expressionStatement(code) : code], at: place };
  }

  private step(s: FormStep): FormStep {
    switch (s.kind) {
      case 'cell':
        return this.plain(own('cell', text(s.name), thunk(s.init ? this.code(s.init) : t.identifier('undefined'))), s.at);
      case 'derived':
        return this.plain(own('derived', text(s.name), thunk(this.code(s.value)), ...(s.deps ? [this.follows(s.deps)] : [])), s.at);
      case 'taken':
        return this.plain(own('taken', texts(s.names), thunk(this.code(s.value)), apart(this.pattern(s.pattern), s.names)), s.at);
      case 'function':
        return this.plain(own('fn', text(s.name), this.code(s.node)), s.at);
      case 'effect': {
        return this.plain(own('effect', text(s.when), this.follows(s.deps), thunk(this.code(s.body))), s.at);
      }
      case 'context':
        return this.plain(own('received', texts([s.name]), t.callExpression(at('$R', 'useContext'), [t.identifier(s.context)]), apart(t.identifier(s.name), [s.name])), s.at);
      case 'provide':
        return { ...s, value: own('provided', thunk(this.code(s.value))) };
      case 'hook':
        return this.used(s);
      case 'run':
        return this.plain(own('run', thunk(t.blockStatement(s.statements.map((x) => this.code(x))))), s.at);
      case 'expose':
        return { ...s, members: this.code(s.members) };
      case 'box':
        return { ...s, init: s.init && own('initial', thunk(this.code(s.init))) };
      case 'element':
      case 'id':
        return s;
      case 'reducer':
        throw new Error('no reader but the React one makes a reducer');
    }
  }

  private follows(deps: t.Expression[] | string): t.Expression {
    return typeof deps === 'string' ? text(deps) : thunk(t.arrayExpression(deps.map((d) => this.code(d))));
  }

  /** A hook of the same conversion sees each new value of what it is given; one of a package gets the value itself. */
  private used(s: Extract<FormStep, { kind: 'hook' }>): FormStep {
    const { callee } = s.call;
    const ours = t.isIdentifier(callee) && this.ownHooks.has(callee.name);
    const args = s.call.arguments.map((a) => {
      if (!ours || !t.isExpression(a)) return this.code(a);
      const once = asNeutral(a, 'initial');
      return once ? own('initial', thunk(runtime('still', thunk(this.code(once[0]!))))) : runtime('passed', thunk(this.code(a)));
    });
    const call = t.callExpression(callee as t.Expression, args as t.Expression[]);
    return this.plain(s.pattern ? own('received', texts(s.names), call, apart(s.pattern, s.names)) : call, s.at);
  }

  /** Reads and writes as questions to the runtime. */
  private visitor(): CodeVisitor {
    const { names } = this;
    return {
      enter: (node, place) => {
        const write = asWrite(node);
        if (write) return place.replace(own('write', text(write.cell), this.code(write.value)));
        const latest = asLatest(node);
        if (latest) return place.replace(own('read', text(latest)));
        const cell = asNeutral(node, 'cell');
        if (cell) return place.replace(own('cellOf', text((cell[0] as t.Identifier).name)));
        const once = asNeutral(node, 'initial');
        if (once) return place.replace(own('initial', thunk(this.code(once[0]!)), t.numericLiteral(this.firsts++)));
        // a chain of fields is one question: what follows `user.name` does not follow the rest of `user`
        if (t.isMemberExpression(node) || t.isOptionalMemberExpression(node)) {
          const path: string[] = [];
          let from: t.Expression | t.Super = node;
          while ((t.isMemberExpression(from) || t.isOptionalMemberExpression(from)) && !from.computed && t.isIdentifier(from.property)) {
            path.unshift(from.property.name);
            from = from.object;
          }
          if (t.isIdentifier(from) && this.isLive(from.name)) from.extra = { ...from.extra, path: path };
        }
        if (t.isObjectProperty(node)) node.shorthand = false;
      },
      name: (node, place) => {
        if (place.role !== 'read' || !t.isIdentifier(node) || !this.isLive(node.name)) return;
        const path = Array.isArray(node.extra?.path) ? (node.extra.path as string[]) : [];
        place.replace(own('read', text(node.name), ...path.map(text)));
      },
      leave: (node) => {
        if (!t.isCallExpression(node) || !t.isIdentifier(node.callee)) return;
        const { callee } = node;
        if (NEUTRAL.some((n) => callee.name === `$${n}`) && !names.has(callee.name)) node.callee = at('$live', callee.name);
      },
      node: (n) => {
        // markup held by code
        this.shape(n);
      },
    };
  }

  private isLive(name: string): boolean {
    const kind = this.names.get(name);
    return kind !== undefined && !STAYS.has(kind);
  }

  /** The names a pattern takes are not reads; the defaults in it may hold some. */
  private pattern(node: t.LVal): t.Node {
    return this.code(t.arrowFunctionExpression([node as t.Identifier], t.blockStatement([]))).params[0]!;
  }

  private code<N extends t.Node>(node: N): N {
    return walkCode(node, this.visitor());
  }

  private node(node: FormNode): FormNode {
    walkNode(node, this.visitor());
    return node;
  }

  /** Elements of the page become the runtime's own; called on the way in, so what is put here is walked like the rest. */
  private shape(n: FormNode): void {
    if (n.kind === 'component') {
      if (n.props.some((p) => p.name === '...')) {
        const events = n.events.map((e): FormAttr => ({ name: e.name, value: e.handler, at: e.at }));
        n.props = [{ name: '...', value: runtime('propsOf', entriesOf([...n.props, ...events])), at: n.at }];
        n.events = [];
      }
      return;
    }
    if (n.kind !== 'element') return;
    if (n.motion) {
      n.events = n.events.map((e) => (e.first.length ? { ...e, first: [], handler: runtime('firstly', texts(e.first), e.handler) } : e));
      // what is merged into the element (`$merge`) is put together with what stands there, as on any other
      if (n.attrs.some((a) => a.name === '...')) n.attrs = [{ name: '...', value: runtime('attrsOf', entriesOf(n.attrs)), at: n.at }];
      return;
    }
    const html = n.children.length === 1 && n.children[0]!.kind === 'html' ? n.children[0] : null;
    const props: FormAttr[] = [
      { name: 'tag', value: text(n.tag), at: n.at },
      { name: 'entries', value: entriesOf(n.attrs), at: n.at },
      { name: 'on', value: t.arrayExpression(n.events.map(listener)), at: n.at },
      { name: 'refs', value: n.ref ?? t.nullLiteral(), at: n.at },
      ...(html ? [{ name: 'html', value: t.objectExpression([t.objectProperty(t.identifier('value'), html.value)]), at: n.at }] : []),
    ];
    const children = html ? [] : n.children;
    Object.assign(n, { kind: 'component', name: '$live.Native', picks: null, props, events: [], ref: null, slots: children.length ? [{ name: 'children', args: [], children }] : [] });
  }
}

/** A parameter without its type, which may stand there but not in a pattern. */
function untyped(p: FormHook['params'][number]): FormHook['params'][number] {
  const target = t.isAssignmentPattern(p) ? p.left : p;
  if ('typeAnnotation' in target) target.typeAnnotation = null;
  if (t.isIdentifier(target)) target.optional = null;
  return p;
}

function entriesOf(attrs: FormAttr[]): t.ArrayExpression {
  return t.arrayExpression(attrs.map((a) => t.arrayExpression([text(a.name), a.value === true ? t.booleanLiteral(true) : a.value])));
}

function listener(e: FormEvent): t.ObjectExpression {
  const field = (name: string, value: t.Expression): t.ObjectProperty => t.objectProperty(t.identifier(name), value);
  return t.objectExpression([field('name', text(e.name)), field('run', e.handler), field('capture', t.booleanLiteral(e.capture)), field('passive', t.booleanLiteral(e.passive)), field('first', texts(e.first)), ...(e.after === undefined ? [] : [field('after', t.numericLiteral(e.after))])]);
}

/** `($whole) => { const { a, b } = $whole; return { a, b }; }` */
function apart(pattern: t.Node, names: string[], value: t.Expression = t.identifier('$whole')): t.ArrowFunctionExpression {
  const read = t.variableDeclaration('const', [t.variableDeclarator(pattern as t.LVal & t.Identifier, value)]);
  const back = t.returnStatement(t.objectExpression(names.map((n) => t.objectProperty(t.identifier(n), t.identifier(n)))));
  return t.arrowFunctionExpression([t.identifier('$whole')], t.blockStatement([read, back]));
}

/** What a caller gives and nobody declares goes to the root, through whatever stands around it. */
function takesRest(view: FormNode, rest: t.Expression): FormNode {
  switch (view.kind) {
    // only an animation library's element is still one
    case 'element':
      return { ...view, attrs: [{ name: '...', value: runtime('attrsOf', entriesOf([...view.attrs, { name: '...', value: rest, at: view.at }])), at: view.at }] };
    case 'component': {
      const last = t.arrayExpression([text('...'), rest]);
      const more = (list: t.Expression): t.ArrayExpression => t.arrayExpression([...(list as t.ArrayExpression).elements, last]);
      if (view.name === '$live.Native') return { ...view, props: view.props.map((p) => (p.name === 'entries' ? { ...p, value: more(p.value as t.Expression) } : p)) };
      const [only] = view.props;
      const events = view.events.map((e): FormAttr => ({ name: e.name, value: e.handler, at: e.at }));
      const together = only?.name === '...' && only.value !== true && t.isCallExpression(only.value) ? only.value.arguments[0] : null;
      const all = t.isArrayExpression(together) ? more(together) : more(entriesOf([...view.props, ...events]));
      return { ...view, events: [], props: [{ name: '...', value: runtime('propsOf', all), at: view.at }] };
    }
    case 'when':
      return { ...view, branches: view.branches.map((b) => (b.children.length === 1 ? { ...b, children: [takesRest(b.children[0]!, rest)] } : b)) };
    case 'keyed':
    case 'presence':
    case 'group':
      return view.children.length === 1 ? ({ ...view, children: [takesRest(view.children[0]!, rest)] } as FormNode) : view;
    default:
      return view;
  }
}
