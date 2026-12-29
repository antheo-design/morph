import * as t from '@babel/types';
import { neutral } from '../../form/calls.js';
import { placeOf } from './announced.js';
import { publicEvent } from './events.js';
import { LiveCode, type Names, type Rewriting, type Target } from '../../form/live/code.js';
import type { Meaning } from '../../form/live/meaning.js';
import { only, present, type Shapes } from '../../form/live/shapes.js';
import { called, id, isCall, isFunc, isMember, memberKey, property, standsAt } from '../../form/live/tree.js';
import { markupValue } from '../../form/names.js';
import { copy } from '../../form/rename.js';
import { inScope, unwrap, type Scope } from '../../form/scope.js';
import type { FormNode } from '../../form/types.js';
import type { Place } from '../../form/walk.js';
import type { SvelteNames } from './names.js';
import type { Report } from './report.js';

type Call = t.CallExpression | t.OptionalCallExpression;

/** What a store of the component is written through: `count.set(1)`, `count.update((n) => n + 1)`. */
export interface Store {
  /** the name its value has: `$count` */
  value: string;
}

export interface Following extends Rewriting {
  /** Svelte follows what the piece reads: a derived value, an effect, the template */
  follows?: boolean;
}

/**
 * Rewrites code written for Svelte into the form's vocabulary. A variable of Svelte is read and written by its name, so
 * most of it is what every live framework has (LiveCode); here are the functions Svelte adds.
 */
export class SvelteCode extends LiveCode {
  /** the props that sending an event calls, with the first place of each */
  readonly sent = new Map<string, t.Node>();
  /** stores that are state of this component, by the store's own name */
  readonly stores = new Map<string, Store>();
  /** the markup of a snippet that code hands on as a value, by its name */
  snippet: ((name: string, at: t.Node) => { params: t.Identifier[]; nodes: FormNode[] } | null) | null = null;
  /** cells whose value Svelte does not look into: a variable of Svelte 4, a store. A method that changes it shows nothing. */
  readonly quiet = new Set<string>();
  /** changes made by a method and said by `list = list` after them, by where they stand (announced.ts) */
  announced: ReadonlySet<number> = new Set();
  /** collections of `svelte/reactivity`, by the cell that holds one */
  readonly collections = new Set<string>();
  /** whether an expression reads state */
  isState: (node: t.Node) => boolean = () => false;
  /** whether calling this sets up state of its own (a function with runes) */
  setsUp: (name: string) => boolean = () => false;

  constructor(
    names: Names,
    protected override readonly report: Report,
    shapes: Shapes,
    private readonly svelte: SvelteNames,
  ) {
    super(names, report, shapes);
  }

  protected override slotProp(slot: string): string {
    return slot === 'default' ? 'children' : slot;
  }

  protected override special(node: t.Node, place: Place, unused: boolean, how: Rewriting): t.Node | null {
    if (isCall(node)) return this.svelteCall(node, place.scope, unused, how);
    if (t.isNewExpression(node) && t.isIdentifier(node.callee) && !inScope(place.scope, node.callee.name) && this.setsUp(node.callee.name)) {
      this.report.loseAll('svelte-class-place', `${node.callee.name} holds state, and it is made here while the code runs; the form has state that is there from the start of a component.`, node);
      return id('undefined', node);
    }
    if (t.isAssignmentExpression(node, { operator: '=' }) && t.isIdentifier(node.left) && t.isIdentifier(unwrap(node.right), { name: node.left.name })) return this.again(node, place.scope, unused, how);
    if (isMember(node) && this.svelte.rune(node.object) && !inScope(place.scope, '$state')) {
      this.report.loseAll('svelte-rune', `${this.svelte.rune(node) ?? 'This rune'} has no reading here.`, node);
      return id('undefined', node);
    }
    return null;
  }

  /**
   * `items = items`, where what changed inside is not in sight: Svelte 4 shows the variable anew. The form shows a value
   * that is another one than before, so it is given a copy.
   */
  private again(node: t.AssignmentExpression, scope: Scope, unused: boolean, how: Rewriting): t.Expression | null {
    const target = this.state(node.left, how, scope);
    if (!target || !this.quiet.has(target.cell.name)) return null;
    const { is } = present(this.shapes.of(this.now(target, scope, how)));
    if (is === 'list' || is === 'object') {
      this.report.took(node, node.left, node.right, unwrap(node.right));
      return this.write(target, (now) => (is === 'list' ? t.arrayExpression([t.spreadElement(now)]) : t.objectExpression([t.spreadElement(now)])), node, scope, how, unused);
    }
    this.report.loseAll('svelte-forced-update', `This gives ${target.cell.name} its own value again to have it shown anew, and what it holds cannot be told, so the form has no copy to give it.`, node);
    return id('undefined', node);
  }

  private svelteCall(node: Call, scope: Scope, unused: boolean, how: Rewriting): t.Expression | null {
    const callee = unwrap(node.callee as t.Expression);
    const args = (): t.CallExpression['arguments'] => node.arguments.map((a) => this.inside(a, scope, how, false));
    const rune = this.svelte.rune(callee);
    if (rune) return this.rune(rune, node, args);
    const head = t.isIdentifier(callee) ? callee.name : isMember(callee) && t.isIdentifier(callee.object) ? callee.object.name : null;
    if (head === null || inScope(scope, head) || how.locals?.has(head)) return null;
    const m = this.meaning(callee, how, scope);
    if (m?.is === 'getter' && !node.arguments.length) {
      this.tookChain(callee);
      this.report.took(node);
      return standsAt(copy(m.value), node);
    }
    if (m?.is === 'emit') return this.dispatch(node, args, unused);
    const store = isMember(callee) && t.isIdentifier(callee.object) ? this.stores.get(callee.object.name) : undefined;
    if (store && isMember(callee)) return this.store(store, memberKey(callee), node, scope, unused, how);
    const api = t.isIdentifier(callee) ? this.svelte.api(callee) : null;
    if (api) return this.api(api, node, scope, how);
    if (t.isIdentifier(callee) && this.setsUp(callee.name)) {
      this.report.loseAll('svelte-hook-place', `${callee.name} sets up state of its own, and it is called here inside other code; call it at the top of the script.`, node);
      return id('undefined', node);
    }
    return null;
  }

  private rune(name: string, node: Call, args: () => t.CallExpression['arguments']): t.Expression {
    const [first] = node.arguments;
    if (name === '$state.snapshot' && t.isExpression(first)) {
      const [value] = args() as t.Expression[];
      this.report.took(node, node.callee, ...parts(node.callee));
      // a copy that nobody else holds; text and numbers have none
      return only(this.shapes.of(value!), 'string', 'number', 'boolean', 'nothing') ? value! : standsAt(t.callExpression(id('structuredClone'), [value!]), node);
    }
    this.report.loseAll('svelte-rune', `${name} is used here in a place this reader has no reading for.`, node);
    return id('undefined', node);
  }

  private api(name: string, node: Call, scope: Scope, how: Rewriting): t.Expression {
    const took = (): void => this.report.took(node, node.callee);
    const [first] = node.arguments;
    if (name === 'tick') {
      took();
      return standsAt(neutral('afterView'), node);
    }
    if (name === 'untrack' && first && t.isExpression(first)) {
      // nothing follows what a handler or a function reads; where something does, the effect or the value looks for it first
      took();
      const fn = unwrap(first);
      if ((how as Following).follows && this.isState(isFunc(fn) ? fn.body : first)) {
        this.report.loseAll('svelte-untrack', 'What is read here is kept out of what Svelte follows, in the middle of code that it follows; put untrack around the whole of an effect after the values it is to follow.', node);
        return id('undefined', node);
      }
      if (!isFunc(fn)) return standsAt(t.callExpression(this.inside(first, scope, how, false), []), node);
      this.report.took(first, fn, t.isBlockStatement(fn.body) && isOneReturn(fn.body) ? fn.body : null, t.isBlockStatement(fn.body) && isOneReturn(fn.body) ? fn.body.body[0] : null);
      return this.inside(called(fn), scope, how, false);
    }
    this.report.loseAll('svelte-api', `The Svelte reader has no reading for ${name}() used this way.`, node);
    return id('undefined', node);
  }

  /** `dispatch('change', value)`: the listener is told of an event of the page's own kind, with the value as its detail. */
  private dispatch(node: Call, args: () => t.CallExpression['arguments'], unused: boolean): t.Expression {
    const event = node.arguments[0] ? unwrap(node.arguments[0]) : null;
    if (!t.isStringLiteral(event) || !unused) {
      this.report.loseAll('svelte-dispatch', t.isStringLiteral(event) ? 'What dispatch gives back is used here; the form has events that give nothing back.' : 'The name of the event sent here is worked out while it runs, so which prop it calls cannot be told.', node);
      return id('undefined', node);
    }
    this.tookChain(node.callee);
    this.report.took(node, event);
    const [, detail] = args();
    const prop = publicEvent(event.value);
    if (!this.sent.has(prop)) this.sent.set(prop, node);
    const options = t.objectExpression([property('detail', t.isExpression(detail) ? detail : t.nullLiteral())]);
    return standsAt(t.optionalCallExpression(id(prop), [t.newExpression(id('CustomEvent'), [t.stringLiteral(event.value), options])], true), node);
  }

  private store(store: Store, method: string | null, node: Call, scope: Scope, unused: boolean, how: Rewriting): t.Expression | null {
    const [first] = node.arguments;
    const target: t.Expression = id(store.value);
    if (!t.isExpression(first) || !unused || (method !== 'set' && method !== 'update')) return null;
    const m = this.meaning(target, how);
    if (m?.is !== 'place') return null;
    this.report.took(node);
    this.tookChain(node.callee);
    if (method === 'set') return this.write(m, () => this.inside(first, scope, how, false), node, scope, how, true);
    const fn = this.inside(first, scope, how, false);
    return this.write(m, (now) => applied(fn, now), node, scope, how, true);
  }

  /** Svelte sees a method change a list in `$state`, and a collection of its own; it does not look into a plain Set or Map. */
  protected override changes(method: string, target: Target, node: t.Node, scope: Scope, how: Rewriting): boolean {
    if (!super.changes(method, target, node, scope, how)) return false;
    const { cell } = target;
    const kind = this.shapes.of(this.now(target, scope, how)).is;
    const seen = kind === 'set' || kind === 'map' ? this.collections.has(cell.name) : !this.quiet.has(cell.name);
    if (seen || cell.kind !== 'cell' || !cell.deep || this.announced.has(placeOf(node))) return true;
    this.report.loseAll('svelte-silent-change', `This changes ${cell.name} from inside, which Svelte does not notice; what the page shows then depends on what else changes. Give ${cell.name} a new value.`, node);
    return false;
  }

  protected override valueOf(m: Meaning, at: t.Node): t.Expression | null {
    if (m.is === 'snippet' && this.snippet) {
      const made = this.snippet(m.name, at);
      return made && standsAt(t.arrowFunctionExpression(made.params, markupValue(made.nodes)), at);
    }
    return this.read(m, at);
  }

  protected override refusal(m: Meaning, name: string): [string, string] | null {
    switch (m.is) {
      case 'getter':
        return ['svelte-getter-value', `The function ${name} is handed on here; in the form it is the value it gives.`];
      case 'emit':
        return ['svelte-dispatch', 'The function that sends events is handed on here, so which events the component sends cannot be told.'];
      case 'api':
        return ['svelte-api', `The Svelte reader has no reading for ${name} used this way.`];
      case 'snippet':
        return ['svelte-snippet-value', `The snippet ${name} is used here as a value; the form has markup where it is shown.`];
      case 'slots':
        return ['svelte-slots-object', 'The slots are handed on as one object; the form has each slot by name.'];
      default:
        return super.refusal(m, name);
    }
  }
}

/** The names a rune is written with: `$state.snapshot` is two. */
function parts(callee: t.Node): t.Node[] {
  return isMember(callee) ? [callee.object, callee.property] : [];
}

export function isOneReturn(body: t.BlockStatement): boolean {
  return body.body.length === 1 && t.isReturnStatement(body.body[0]) && !!body.body[0].argument;
}

/** `(n) => n + 1` given a value: the value put in its place where that reads it once, else the call. */
function applied(fn: t.Expression, now: t.Expression): t.Expression {
  const f = unwrap(fn);
  if (t.isArrowFunctionExpression(f) && t.isExpression(f.body) && f.params.length === 1 && t.isIdentifier(f.params[0])) {
    const { name } = f.params[0];
    let reads = 0;
    let inner = false;
    t.traverseFast(f.body, (n) => {
      if (t.isIdentifier(n, { name })) reads++;
      if (t.isFunction(n)) inner = true;
    });
    if (!inner && reads <= 1) return replaced(f.body, name, now);
  }
  return t.callExpression(fn, [now]);
}

function replaced(body: t.Expression, name: string, value: t.Expression): t.Expression {
  if (t.isIdentifier(body, { name })) return value;
  const holder = t.expressionStatement(body);
  const visit = (node: t.Node): void => {
    const fields = node as unknown as Record<string, unknown>;
    for (const key of t.VISITOR_KEYS[node.type] ?? []) {
      if (key === 'property' && isMember(node) && !node.computed) continue;
      if (key === 'key' && t.isObjectProperty(node) && !node.computed) continue;
      const child = fields[key];
      if (Array.isArray(child)) child.forEach((c: t.Node | null, i) => (c && t.isIdentifier(c, { name }) ? (child[i] = value) : c && visit(c)));
      else if (child && t.isIdentifier(child as t.Node, { name })) {
        fields[key] = value;
        if (t.isObjectProperty(node)) node.shorthand = false;
      } else if (child) visit(child as t.Node);
    }
  };
  visit(holder);
  return holder.expression;
}
