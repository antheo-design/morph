import * as t from '@babel/types';
import { callsLater, isHarmless, RUNS_NOW } from '../../../form/known-calls.js';
import { asLatest, asMarkup, asWrite } from '../../../form/names.js';
import { freeNames } from '../../../form/rename.js';
import { namesOf, unwrap } from '../../../form/scope.js';
import { walkCode, walkComponent, walkHook, type CodeVisitor } from '../../../form/walk.js';
import type { Facts } from './facts.js';

/** A function of the component by its name, or one written inside other code. */
export type Held = string | t.Function;

/**
 * Which functions of the component a value may hold, so which ones run when it is called, or when code nobody can see is given
 * it. Every value a name is given anywhere counts, whatever the order: a table of handlers, a function in a variable or a ref,
 * a parameter of the component's own functions, the callbacks of a hook. So the answer may have too many, and never too few.
 */
export class HeldFunctions {
  /** what each name may stand for. Inside a component a name of its own means one thing (form/check.ts) */
  private readonly values = new Map<string, t.Node[]>();
  /** what was given to code that cannot be seen: it may keep it and call it whenever something of it runs */
  private readonly given: t.Node[] = [];
  private readonly heard: t.Node[] = [];
  private outsideHas: ReadonlySet<Held> | null = null;
  private listening: ReadonlySet<Held> | null = null;

  constructor(private readonly facts: Facts) {
    const { of } = facts;
    for (const s of of.steps) {
      if (s.kind === 'cell' || s.kind === 'box') this.add([s.name], s.init);
      if (s.kind === 'derived') this.add([s.name], s.value);
      if (s.kind === 'taken') this.add(s.names, s.value);
      if (s.kind === 'expose') this.given.push(s.members);
      if (s.kind === 'hook') {
        for (const a of s.call.arguments) {
          this.add(s.names, a);
          this.given.push(a);
        }
      }
    }
    const visitor: CodeVisitor = {
      enter: (n) => this.look(n),
      node: (n) => {
        // a call of something in a component may have it tell what it was told to tell (`list.current.select(3)`)
        if (n.kind === 'component' && n.ref) for (const v of [...n.props.map((p) => p.value), ...n.events.map((e) => e.handler)]) if (v !== true) this.add([...freeNames(n.ref)], v);
      },
    };
    if ('view' in of) walkComponent(of, visitor);
    else walkHook(of, visitor);
  }

  /** What was handed to code that cannot be seen. */
  get outside(): ReadonlySet<Held> {
    return (this.outsideHas ??= this.in(...this.given));
  }

  /** Listeners that code put on the page itself. */
  get listeners(): ReadonlySet<Held> {
    return (this.listening ??= this.in(...this.heard));
  }

  /** The functions these values may hold, or give when they are called. */
  in(...values: readonly t.Node[]): Set<Held> {
    const found = new Set<Held>();
    const seen = new Set<string>();
    const visit = (value: t.Node): void => {
      walkCode(value, {
        enter: (n) => {
          if (asLatest(n) !== null) name(asLatest(n)!);
          if (!t.isFunction(n)) return undefined;
          hold(n, n);
          return false;
        },
        name: (n, place) => void (place.role === 'read' && name(n.name)),
      });
    };
    const name = (n: string): void => {
      if (seen.has(n)) return;
      seen.add(n);
      const own = this.facts.functions.get(n);
      if (own) hold(n, own.node);
      this.values.get(n)?.forEach(visit);
    };
    const hold = (f: Held, fn: t.Function): void => {
      if (found.has(f)) return;
      found.add(f);
      // `const step = (by) => () => { … }`: the one that writes is in what it gives
      returned(fn).forEach(visit);
    };
    values.forEach(visit);
    return found;
  }

  private add(names: readonly string[], value: t.Node | null | undefined): void {
    if (!value || t.isLiteral(value)) return;
    for (const n of names) {
      const known = this.values.get(n);
      if (known) known.push(value);
      else this.values.set(n, [value]);
    }
  }

  private look(n: t.Node): void {
    const write = asWrite(n);
    if (write) return this.add([write.cell], write.value);
    if (t.isVariableDeclarator(n)) return this.add(namesOf(n.id), n.init);
    if (t.isForOfStatement(n)) return this.add(t.isVariableDeclaration(n.left) ? n.left.declarations.flatMap((d) => namesOf(d.id)) : namesOf(n.left), n.right);
    if (t.isFunctionDeclaration(n) && n.id) return this.add([n.id.name], n);
    if (t.isAssignmentExpression(n)) {
      const root = rootOf(n.left);
      if (!t.isIdentifier(root)) return this.add(namesOf(root), n.right);
      this.add([root.name], n.right);
      if (this.isOutside(root)) this.given.push(n.right);
      return;
    }
    if (t.isCallExpression(n) || t.isOptionalCallExpression(n) || t.isNewExpression(n)) this.call(n);
  }

  private call(n: t.CallExpression | t.OptionalCallExpression | t.NewExpression): void {
    if (asLatest(n) !== null || asMarkup(n)) return;
    const callee = unwrap(n.callee);
    const own = t.isFunction(callee) ? callee : t.isIdentifier(callee) ? this.facts.functions.get(callee.name)?.node : undefined;
    if (own) return own.params.forEach((p, i) => (t.isRestElement(p) ? n.arguments.slice(i) : n.arguments.slice(i, i + 1)).forEach((a) => this.add(namesOf(p), a)));
    const method = methodOf(callee);
    const receiver = method === null ? null : (callee as t.MemberExpression).object;
    if (method !== null && RUNS_NOW.has(method)) {
      // the callback is given the items, and in `reduce` what it gave before
      for (const a of n.arguments) if (t.isFunction(a)) for (const p of a.params) for (const v of [receiver!, ...n.arguments.filter((x) => x !== a)]) this.add(namesOf(p), v);
    }
    // `queue.push(run)`: what is called on a value may stay in it
    const root = receiver && rootOf(receiver);
    if (t.isIdentifier(root)) n.arguments.forEach((a) => this.add([root.name], a));
    if (method === 'addEventListener') this.heard.push(...n.arguments);
    else if (!callsLater(n) && !isHarmless(callee)) this.given.push(...n.arguments);
  }

  /** Something that is there without this component: an import, a constant of the module, a global. */
  private isOutside(root: t.Identifier): boolean {
    return !this.facts.kind(root.name) && !this.values.has(root.name);
  }
}

/** The name of the method a call asks for, when it is written out. */
export function methodOf(callee: t.Node): string | null {
  return (t.isMemberExpression(callee) || t.isOptionalMemberExpression(callee)) && !callee.computed && t.isIdentifier(callee.property) ? callee.property.name : null;
}

export function rootOf(node: t.Node): t.Node {
  let n = unwrap(node);
  while (t.isMemberExpression(n) || t.isOptionalMemberExpression(n)) n = unwrap(n.object);
  return n;
}

/** What a function gives back, as far as it is written in its own `return`s. */
function returned(fn: t.Function): t.Node[] {
  if (!t.isBlockStatement(fn.body)) return [fn.body];
  const out: t.Node[] = [];
  walkCode(fn.body, {
    enter: (n) => {
      if (t.isFunction(n)) return false;
      if (t.isReturnStatement(n) && n.argument) out.push(n.argument);
      return undefined;
    },
  });
  return out;
}
