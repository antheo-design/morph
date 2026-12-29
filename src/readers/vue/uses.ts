import * as t from '@babel/types';
import { inScope } from '../../form/scope.js';
import { walkCode } from '../../form/walk.js';
import { codeOf, type Markup, type Piece } from './markup.js';
import { isFunc, keyOf } from '../../form/live/tree.js';

/** One place that names something the setup code declares. */
export interface Use {
  node: t.Identifier;
  /** the nodes around it, the nearest first */
  above: t.Node[];
  /** in the template, where a ref at the top level is read by its bare name */
  template: boolean;
  /** Vue follows what is read here: the template, a computed, the source of a watcher, a watchEffect */
  tracked: boolean;
  /** inside a function, so it runs later than the setup code itself */
  later: boolean;
  /** in the code of an event listener of the template, whose result nobody reads */
  handler: boolean;
  /** in the code given to a prop of a component of the template */
  given: Piece['given'];
}

const WATCHES = new Set(['watch', 'watchEffect', 'watchPostEffect', 'watchSyncEffect']);
/** Calls whose first argument is a function Vue runs again when what it reads changes. */
const FOLLOWS = new Set(['computed', 'watch', 'watchEffect', 'watchPostEffect', 'watchSyncEffect', 'toRef', 'toValue']);
/** Every use of the names a setup declares. It is looked at first, because what a ref becomes depends on how it is used. */
export class Uses {
  private readonly all = new Map<string, Use[]>();
  /** whether the setup has a watcher, which sees every value there is on the way to the last */
  watches = false;

  constructor(statements: t.Statement[], markup: Markup | null, isVue: (callee: t.Node) => string | null, render: t.Function | null = null) {
    for (const s of statements) this.collect(s, false, new Set(), isVue);
    if (render) this.collect(render, true, new Set(), isVue);
    if (!markup) return;
    for (const { written, tracked, listener, given, locals } of markup.pieces()) for (const node of codeOf(written)) this.collect(node, tracked, locals, isVue, true, listener, given);
  }

  of(name: string): Use[] {
    return this.all.get(name) ?? [];
  }

  /** The names a template reads that nothing in it declares. */
  *inTemplate(): Generator<Use> {
    for (const uses of this.all.values()) for (const use of uses) if (use.template) yield use;
  }

  private collect(root: t.Node, tracked: boolean, locals: ReadonlySet<string>, isVue: (callee: t.Node) => string | null, template = false, handler = false, given: Piece['given'] = null): void {
    const above: t.Node[] = [];
    const follows: boolean[] = [tracked];
    const watches = (): void => void (this.watches = true);
    walkCode(root, {
      enter(node) {
        const parent = above[0];
        above.unshift(node);
        const vue = t.isCallExpression(parent) && parent.arguments[0] === node ? isVue(parent.callee) : null;
        if (vue !== null && WATCHES.has(vue)) watches();
        // a function given to an attribute runs when it is called, not while the page is drawn
        const handler = isFunc(node) && (template ? !parent || t.isObjectProperty(parent) : t.isObjectProperty(parent) && /^on[^a-z]/.test(keyOf(parent) ?? ''));
        follows.unshift((vue !== null && FOLLOWS.has(vue)) || (follows[0]! && !handler));
      },
      leave() {
        above.shift();
        follows.shift();
      },
      name: (node, place) => {
        if (place.role === 'declare' || !t.isIdentifier(node) || inScope(place.scope, node.name) || locals.has(node.name)) return;
        const around = above.slice(1);
        const use: Use = { node, above: around, template, tracked: follows[0]!, later: around.some((n) => t.isFunction(n)), handler, given };
        this.all.set(node.name, [...(this.all.get(node.name) ?? []), use]);
      },
    });
  }
}
