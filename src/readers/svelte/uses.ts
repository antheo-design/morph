import * as t from '@babel/types';
import { chainOf, changesInside, replaces, type Named } from '../../form/live/uses.js';
import { functionsOf, isMember, memberKey } from '../../form/live/tree.js';
import { inScope, unwrap } from '../../form/scope.js';
import { walkCode } from '../../form/walk.js';
import type { SvelteNames } from './names.js';
import type { Site } from './site.js';

/** One place that names something the script declares. */
export interface Use extends Named {
  /** in the template */
  template: boolean;
  /**
   * Svelte follows what is read here: `shown` for the template and values worked out for it (`$derived`), `effect` for an
   * `$effect` outside `untrack`
   */
  tracked: Follows;
  /** inside a function, so it runs later than the script itself */
  later: boolean;
  /** `bind:value={x}` gives it a new value */
  bound: boolean;
  /** `bind:value={x.name}` gives something in it a new value */
  boundInside: boolean;
  /** the function of the component it stands in */
  inside: string | null;
  /** in a listener of an element, whose result nobody reads */
  handler: boolean;
  /** given to a component as a prop */
  given: { tag: string; prop: string } | null;
}

export type Follows = 'shown' | 'effect' | null;

export interface TemplatePiece {
  node: t.Node;
  locals: ReadonlySet<string>;
  /** a listener, which runs later */
  handler: boolean;
  bound: boolean;
  /** what it is given to: a component, as this prop */
  given?: { tag: string; prop: string };
}

/** Functions whose first argument Svelte runs again when what it reads changes. */
const FOLLOWS = new Map<string, Follows>([
  ['$derived', 'shown'],
  ['$derived.by', 'shown'],
  ['$effect', 'effect'],
  ['$effect.pre', 'effect'],
]);
const AT_ONCE = /^(?:map|filter|find|findLast|findIndex|findLastIndex|some|every|reduce|reduceRight|flatMap|forEach|sort|toSorted|from)$/;

/** `list.map((x) => …)`: whether a function is called while the code around it runs. */
export function runsAtOnce(fn: t.Node, parent: t.Node | null): boolean {
  if (!t.isCallExpression(parent) && !t.isOptionalCallExpression(parent)) return false;
  const callee = unwrap(parent.callee as t.Expression);
  return callee === fn || (isMember(callee) && AT_ONCE.test(memberKey(callee) ?? ''));
}

/** Whether a use changes something inside the value, in code or through a binding. */
export const changesValue = (u: Use): boolean => u.boundInside || changesInside(u);

/** Every use of the names a script declares. It is looked at first, because what a variable becomes depends on how it is used. */
export class Uses {
  private readonly all = new Map<string, Use[]>();
  private readonly functions: ReadonlyMap<string, t.Function>;

  constructor(statements: readonly t.Statement[], template: Iterable<TemplatePiece>, private readonly names: SvelteNames, legacy: boolean) {
    this.functions = new Map(functionsOf([...statements]));
    for (const s of statements) {
      const label = legacy && t.isLabeledStatement(s) && s.label.name === '$';
      this.collect(s, { tracked: label ? 'shown' : null, template: false, handler: false, bound: false, given: null, locals: new Set() });
    }
    for (const p of template) this.collect(p.node, { tracked: p.handler ? null : 'shown', template: true, handler: p.handler, bound: p.bound, given: p.given ?? null, locals: p.locals });
    this.throughFunctions();
  }

  of(name: string): readonly Use[] {
    return this.all.get(name) ?? [];
  }

  /** The function a name of the script stands for, when it always stands for that one. */
  func(name: string): t.Function | null {
    return this.isReplaced(name) ? null : (this.functions.get(name) ?? null);
  }

  used(): Iterable<string> {
    return this.all.keys();
  }

  /** Whether the name itself gets another value somewhere. */
  isReplaced(name: string): boolean {
    return this.of(name).some((u) => u.bound || replaces(u));
  }

  private collect(root: t.Node, how: { tracked: Follows; template: boolean; handler: boolean; bound: boolean; given: Use['given']; locals: ReadonlySet<string> }): void {
    const above: t.Node[] = [];
    const follows: Follows[] = [how.tracked];
    const { names } = this;
    walkCode(root, {
      enter(node) {
        const parent = above[0] ?? null;
        above.unshift(node);
        const call = t.isCallExpression(parent) && parent.arguments[0] === node ? parent : null;
        const rune = call && FOLLOWS.get(names.rune(call.callee) ?? '');
        if (call && names.api(call.callee) === 'untrack') follows.unshift(null);
        else if (rune) follows.unshift(rune);
        // the function given to a rune is what it runs; any other runs when it is called
        else follows.unshift(t.isFunction(node) && parent !== null && !(t.isCallExpression(parent) && FOLLOWS.has(names.rune(parent.callee) ?? '')) && !runsAtOnce(node, parent) ? null : follows[0]!);
      },
      leave() {
        above.shift();
        follows.shift();
      },
      name: (node, place) => {
        if (place.role === 'declare' || !t.isIdentifier(node) || inScope(place.scope, node.name) || how.locals.has(node.name)) return;
        const around = above.slice(1);
        const use: Use = { node, above: around, template: how.template, tracked: follows[0]!, later: around.some((n) => t.isFunction(n)), bound: how.bound && around.length === 0, boundInside: how.bound && around.length > 0 && !chainOf({ node, above: around }).above.length, inside: how.template ? null : functionAround(around), handler: how.handler, given: how.given };
        this.all.set(node.name, [...(this.all.get(node.name) ?? []), use]);
      },
    });
  }

  /** What a function reads is followed when something that follows its reads calls it. */
  private throughFunctions(): void {
    const followed = new Map<string, Follows>();
    for (let changed = true; changed; ) {
      changed = false;
      const mark = (name: string, by: Follows): void => {
        if (!by || followed.get(name) === 'shown' || followed.get(name) === by) return;
        followed.set(name, by);
        changed = true;
      };
      // a listener that is only named (`onclick={toggle}`) runs later; what is called or handed on may run now
      for (const [name, uses] of this.all) for (const u of uses) if (!(u.template && !u.above.length)) mark(name, u.tracked);
      for (const uses of this.all.values()) for (const u of uses) {
        const by = u.inside === null || u.tracked === 'shown' ? null : followed.get(u.inside);
        if (by && by !== u.tracked) [u.tracked, changed] = [by, true];
      }
    }
  }
}

/** The names a piece of code calls while it runs, and not later. */
export function calledBy(code: t.Node): Set<string> {
  const out = new Set<string>();
  walkCode(code, {
    enter(n, place) {
      if (t.isFunction(n) && n !== code && !(place.parent && runsAtOnce(n, place.parent))) return false;
      const callee = t.isCallExpression(n) || t.isOptionalCallExpression(n) ? unwrap(n.callee) : null;
      if (t.isIdentifier(callee) && !inScope(place.scope, callee.name)) out.add(callee.name);
      return undefined;
    },
  });
  return out;
}

/** The state and the props that a function of the script reads and that can have another value later, also through others it calls. */
export function readBy(name: string, s: Site, seen = new Set<string>()): string[] {
  const fn = seen.has(name) ? null : s.uses.func(name);
  if (!fn) return [];
  seen.add(name);
  const own = [...s.uses.used()].filter((x) => {
    const cell = s.table.cellOf(x);
    if (!cell || !['cell', 'derived', 'prop'].includes(cell.kind)) return false;
    const uses = s.uses.of(x);
    return uses.some((u) => u.inside === name && !replaces(u)) && (cell.kind !== 'cell' || s.uses.isReplaced(x) || uses.some(changesValue));
  });
  return [...own, ...[...calledBy(fn)].flatMap((x) => readBy(x, s, seen))];
}

/** The name of the function at the top of the script that holds this place. */
function functionAround(above: readonly t.Node[]): string | null {
  const top = above.at(-1);
  if (t.isFunctionDeclaration(top)) return top.id?.name ?? null;
  if (!t.isVariableDeclaration(top)) return null;
  const d = above.at(-2);
  return t.isVariableDeclarator(d) && t.isIdentifier(d.id) && t.isFunction(d.init) ? d.id.name : null;
}
