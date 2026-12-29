import * as t from '@babel/types';
import { LIST_CHANGES } from '../../form/live/changes.js';
import { id, isStill, memberKey, standsAt } from '../../form/live/tree.js';
import { typeOf, widened } from '../../form/live/values.js';
import { copy } from '../../form/rename.js';
import { inScope, namesOf, unwrap } from '../../form/scope.js';
import { walkCode } from '../../form/walk.js';
import { readsState } from './live.js';
import { SCRIPT, type Site } from './site.js';
import { runsAtOnce } from './uses.js';

/** One `$:` statement, with the variables it gives a value and those it looks at. */
interface Rule {
  label: t.LabeledStatement;
  body: t.Statement;
  /** names it gives another value, in the order they appear */
  sets: string[];
  /** names it reads, but for `=` on the name itself: what makes Svelte run it again */
  reads: Set<string>;
  /** the variables this rule alone gives values, so that they are worked out from what it reads */
  owns: boolean;
  /** the names it gives a new value before it reads them */
  afresh: ReadonlySet<string>;
}

interface Declared {
  d: t.VariableDeclarator;
  statement: t.VariableDeclaration;
}

/**
 * The `$:` statements of Svelte 4. They run after the script, each one after those that give what it reads, and again
 * whenever one of the names it mentions has changed. What a variable is that only one of them gives a value, in every way
 * through it, is a value worked out from others; everything else such a statement does is an effect that runs before the
 * page is drawn.
 */
export class Reactive {
  /** the script without them, and without the variables they work out */
  readonly others: t.Statement[];
  private readonly rules: Rule[];
  private readonly declared = new Map<string, Declared>();

  constructor(
    private readonly s: Site,
    statements: t.Statement[],
  ) {
    const labels = statements.filter((x): x is t.LabeledStatement => t.isLabeledStatement(x) && x.label.name === '$');
    for (const x of statements) if (t.isVariableDeclaration(x)) for (const d of x.declarations) if (t.isIdentifier(d.id)) this.declared.set(d.id.name, { d, statement: x });
    const found = labels.map((label) => this.look(label));
    for (const r of found) r.owns = r.sets.length > 0 && r.sets.every((n) => this.isOwn(n, r, found)) && givesAll(r.body, new Set(r.sets)) && onlyGives(r.body, new Set(r.sets), r.afresh);
    this.rules = this.inOrder(found);
    const owned = new Set(found.filter((r) => r.owns).flatMap((r) => r.sets));
    this.others = statements.filter((x) => !labels.includes(x as t.LabeledStatement)).flatMap((x): t.Statement[] => {
      if (!t.isVariableDeclaration(x)) return [x];
      const left = x.declarations.filter((d) => !(t.isIdentifier(d.id) && owned.has(d.id.name)));
      if (left.length === x.declarations.length) return [x];
      return left.length ? [standsAt(t.variableDeclaration(x.kind as 'let', left), x)] : [];
    });
    for (const r of this.rules) this.claim(r);
  }

  private look(label: t.LabeledStatement): Rule {
    const { s } = this;
    const sets: string[] = [];
    const reads = new Set<string>();
    walkCode(label.body, {
      name: (n, place) => {
        if (!t.isIdentifier(n) || place.role === 'declare' || inScope(place.scope, n.name)) return;
        const written = isGiven(n, label.body);
        if (written && !sets.includes(n.name)) sets.push(n.name);
        if (written !== 'whole') reads.add(n.name);
      },
    });
    // `total = 0; for (…) total += …`: what it reads of its own is what it gave a moment ago
    const afresh = new Set(sets.filter((n) => startsAfresh(label.body, n)));
    for (const n of afresh) reads.delete(n);
    const known = (n: string): boolean => this.declared.has(n) || s.table.has(n) || n.startsWith('$') || !s.names.declared.has(n);
    return { label, body: label.body, sets: sets.filter(known), reads, afresh, owns: false };
  }

  /** Whether this rule is the only code that gives the variable a value. */
  private isOwn(name: string, rule: Rule, all: readonly Rule[]): boolean {
    const { s } = this;
    if (s.table.has(name) || name.startsWith('$')) return false;
    // read by the script itself it is what it was declared with: no statement has run yet
    if (s.uses.of(name).some((u) => !u.template && !u.later && !u.above.some((n) => t.isLabeledStatement(n)) && !given(u.node, u.above))) return false;
    if (all.some((r) => r !== rule && r.sets.includes(name)) || rule.reads.has(name)) return false;
    const inside = new Set<t.Node>();
    t.traverseFast(rule.label, (n) => void inside.add(n));
    return s.uses.of(name).every((u) => inside.has(u.node) || (!u.bound && !u.boundInside && !given(u.node, u.above)));
  }

  /** Each rule after those that give what it reads. */
  private inOrder(rules: Rule[]): Rule[] {
    const out: Rule[] = [];
    const busy = new Set<Rule>();
    const visit = (r: Rule): void => {
      if (out.includes(r) || busy.has(r)) return;
      busy.add(r);
      for (const other of rules) if (other !== r && other.sets.some((n) => r.reads.has(n))) visit(other);
      busy.delete(r);
      out.push(r);
    };
    rules.forEach(visit);
    return out;
  }

  private claim(r: Rule): void {
    const { s } = this;
    for (const name of r.sets) {
      if (r.owns) {
        const form = s.table.claim(name, 'derived');
        s.table.mean(name, r.sets.length > 1 ? { is: 'plain', name: form } : { is: 'place', cell: { name: form, kind: 'derived', write: { by: 'nobody', why: 'it is worked out from other values' }, deep: false }, path: [] });
      } else if (!this.declared.has(name) && !s.table.has(name) && !name.startsWith('$')) {
        // `$: total = …`, where something else gives total another value too: state without a declaration of its own
        const form = s.table.claim(name, 'cell');
        s.table.mean(name, { is: 'place', cell: { name: form, kind: 'cell', write: { by: 'cell' }, deep: true }, path: [] });
        s.code.quiet.add(form);
        this.bare.push({ name, form, at: r.label });
      }
    }
  }

  /** variables that only `$:` declares, and that are more than what it works out */
  private readonly bare: { name: string; form: string; at: t.Node }[] = [];

  /** Puts the variables in place that have no declaration but their `$:`, which the script may read before it has run. */
  declare(): void {
    const { s } = this;
    for (const b of this.bare) s.steps.push({ kind: 'cell', name: b.form, init: null, lazy: false, type: null, at: s.report.at(b.at) });
  }

  read(): void {
    const { s } = this;
    for (const r of this.rules) {
      s.report.took(r.label, r.label.label);
      if (r.owns) this.worksOut(r);
      else this.runs(r);
    }
  }

  /** `$: doubled = count * 2`, `$: if (a) x = 1; else x = 2;` */
  private worksOut(r: Rule): void {
    const { s } = this;
    const at = s.report.at(r.label);
    const deps = this.deps(r);
    const told = deps ? { deps } : {};
    const forms = r.sets.map((n) => (s.table.meaning(n, 'script') as { cell?: { name: string }; name?: string }).cell?.name ?? n);
    const typed = r.sets.map((n) => {
      const known = this.declared.get(n);
      if (known) s.report.took(known.statement, known.d, known.d.id);
      if (known?.d.init) s.report.leftOut(known.d.init);
      return known ? typeOf(known.d.id) : null;
    });
    const only = t.isExpressionStatement(r.body) ? unwrap(r.body.expression) : null;
    if (t.isAssignmentExpression(only)) {
      const value = s.code.rewrite(copy(only.right), { ...SCRIPT, follows: true } as typeof SCRIPT);
      s.report.took(r.body, (r.body as t.ExpressionStatement).expression, only);
      if (t.isIdentifier(only.left)) {
        s.report.took(only.left);
        const [form] = forms;
        const type = typed[0] ?? null;
        s.table.shapes.set(form!, type ? s.shapes.ofType({ type, file: s.file }) : widened(s.shapes.of(value)));
        s.steps.push({ kind: 'derived', name: form!, value, memo: true, type, ...told, at });
        return;
      }
      // `$: ({ a, b } = value)`
      s.report.leftOut(only.left);
      const names = new Map(r.sets.map((n) => [n, s.table.meaning(n, 'script')]));
      const pattern = copy(only.left) as t.LVal;
      t.traverseFast(pattern, (n) => {
        const m = t.isIdentifier(n) ? names.get(n.name) : undefined;
        if (t.isIdentifier(n) && m?.is === 'plain') n.name = m.name;
      });
      const own = namesOf(pattern);
      s.steps.push({ kind: 'taken', pattern, names: own, value, at });
      return;
    }
    // the whole statement becomes a function that gives what it sets
    const body = copy(r.body);
    const local = t.variableDeclaration('let', r.sets.map((n) => t.variableDeclarator(id(n))));
    const back = t.returnStatement(r.sets.length === 1 ? id(r.sets[0]!) : t.objectExpression(r.sets.map((n) => t.objectProperty(id(n), id(n), false, true))));
    const inner = t.isBlockStatement(body) ? body.body : [body];
    if (t.isBlockStatement(r.body)) s.report.took(r.body);
    const fn = t.arrowFunctionExpression([], t.blockStatement([local, ...inner, back]));
    const value = s.code.rewrite(t.callExpression(fn, []), { ...SCRIPT, follows: true } as typeof SCRIPT);
    if (r.sets.length === 1) s.steps.push({ kind: 'derived', name: forms[0]!, value, memo: true, type: typed[0] ?? null, ...told, at });
    else s.steps.push({ kind: 'taken', pattern: t.objectPattern(r.sets.map((n, i) => t.objectProperty(id(n), id(forms[i]!), false, n === forms[i]))), names: forms, value, at });
  }

  /** A statement that does something: it runs before the page is drawn, whenever a name in it has changed. */
  private runs(r: Rule): void {
    const { s } = this;
    const own = r.sets.filter((n) => !r.afresh.has(n) && r.reads.has(n) && readsItself(r.body, n));
    if (own.length) {
      return s.report.loseAll('svelte-reactive-self', `This statement works out ${own.join(' and ')} from its own value. Svelte runs it once for each change, and an effect of the form would go on; keep the value before in another variable.`, r.label);
    }
    const given = this.givenBy(r.body);
    for (const before of this.rules.slice(0, this.rules.indexOf(r))) {
      const late = [...given].find((n) => before.reads.has(n));
      if (late) return s.report.loseAll('svelte-reactive-order', `This gives ${late} a value after another $: statement has looked at it, and Svelte does not run that one again until something else changes. Write this statement above it.`, r.label);
    }
    const body = s.code.rewrite(copy(t.isBlockStatement(r.body) ? r.body : t.blockStatement([r.body])), SCRIPT);
    if (t.isBlockStatement(r.body)) s.report.took(r.body);
    const deps = this.deps(r, true) ?? [];
    s.steps.push({ kind: 'effect', when: 'before-update', deps: deps.length ? deps : 'mount', body, at: s.report.at(r.label) });
  }

  /** The names a statement gives a value at once, in its own code or in the functions of the component it calls. */
  private givenBy(body: t.Node, seen = new Set<t.Node>()): Set<string> {
    const out = new Set<string>();
    if (seen.has(body)) return out;
    seen.add(body);
    walkCode(body, {
      enter: (n, place) => {
        if (t.isFunction(n) && n !== body && !runsAtOnce(n, place.parent)) return false;
        const target = t.isAssignmentExpression(n) ? n.left : t.isUpdateExpression(n) ? n.argument : null;
        const names = target ? (t.isPattern(target) ? namesOf(target) : [rootOf(target)].flatMap((x) => (t.isIdentifier(x) ? [x.name] : []))) : [];
        for (const name of names) if (!inScope(place.scope, name)) out.add(name);
        if (t.isCallExpression(n) && t.isIdentifier(n.callee) && !inScope(place.scope, n.callee.name)) {
          const fn = this.s.uses.func(n.callee.name);
          if (fn) for (const name of this.givenBy(fn, seen)) out.add(name);
        }
        return undefined;
      },
    });
    return out;
  }

  /**
   * What Svelte 4 looks at to run a statement again: the names written in it, and not what a function it calls reads.
   * Null for a value that needs no list, because all it reads is written in it.
   */
  private deps(r: Rule, always = false): t.Expression[] | null {
    const { s } = this;
    const names = [...r.reads].filter((n) => {
      const m = s.table.meaning(n, 'script');
      return m !== null && m.is !== 'emit' && m.is !== 'lost' && m.is !== 'snippet' && readsState(id(n), s) && s.table.kinds.get('name' in m && typeof m.name === 'string' ? m.name : '') !== 'function';
    });
    const calls = [...r.reads].some((n) => {
      const m = s.table.meaning(n, 'script');
      return m?.is === 'plain' && s.table.kinds.get(m.name) === 'function';
    });
    if (!always && !calls) return null;
    return names.map((n) => s.code.rewrite(id(n), SCRIPT)).filter((n) => isStill(n));
  }
}

/** How a statement gives the name another value: the whole of it, something inside it, or not at all. */
function isGiven(name: t.Identifier, root: t.Statement): 'whole' | 'changed' | null {
  let found: 'whole' | 'changed' | null = null;
  t.traverseFast(root, (n) => {
    if (t.isAssignmentExpression(n)) {
      if (n.left === name) found = n.operator === '=' ? 'whole' : 'changed';
      else if (t.isPattern(n.left)) {
        const targets = new Set<t.Node>();
        t.traverseFast(n.left, (x) => void (t.isIdentifier(x) && targets.add(x)));
        if (targets.has(name) && namesOf(n.left).includes(name.name)) found = 'whole';
      } else if (rootOf(n.left) === name) found = 'changed';
    } else if (t.isUpdateExpression(n) && rootOf(n.argument) === name) found = 'changed';
  });
  return found;
}

function rootOf(node: t.Node): t.Node {
  let n = unwrap(node);
  while (t.isMemberExpression(n)) n = unwrap(n.object);
  return n;
}

function given(node: t.Identifier, above: readonly t.Node[]): boolean {
  const statement = above.at(-1);
  return statement !== undefined && t.isStatement(statement) ? isGiven(node, statement) !== null : above.some((n) => (t.isAssignmentExpression(n) && rootOf(n.left) === node) || (t.isUpdateExpression(n) && rootOf(n.argument) === node));
}

/** Whether every way through a statement gives each of the names a value. */
function givesAll(body: t.Statement, names: ReadonlySet<string>): boolean {
  const gives = (s: t.Statement | null | undefined): Set<string> => {
    if (!s) return new Set();
    if (t.isBlockStatement(s)) return new Set(s.body.flatMap((x) => [...gives(x)]));
    if (t.isExpressionStatement(s)) {
      const e = unwrap(s.expression);
      return new Set(t.isAssignmentExpression(e, { operator: '=' }) ? (t.isIdentifier(e.left) ? [e.left.name] : t.isPattern(e.left) ? namesOf(e.left) : []) : []);
    }
    if (t.isIfStatement(s)) {
      const [a, b] = [gives(s.consequent), gives(s.alternate)];
      return new Set([...a].filter((n) => b.has(n)));
    }
    return new Set();
  };
  const all = gives(body);
  return [...names].every((n) => all.has(n));
}

/** Whether a block gives the name a new value before anything in it reads the old one. */
function startsAfresh(body: t.Statement, name: string): boolean {
  if (!t.isBlockStatement(body)) return false;
  const first = body.body.find((x) => mentions(x, name));
  const e = t.isExpressionStatement(first) ? unwrap(first.expression) : null;
  return t.isAssignmentExpression(e, { operator: '=' }) && t.isIdentifier(e.left, { name }) && !mentions(e.right, name);
}

function mentions(node: t.Node, name: string): boolean {
  let found = false;
  t.traverseFast(node, (n) => void (t.isIdentifier(n, { name }) && (found = true)));
  return found;
}

/** Whether a statement does nothing but give the names their values, with constants of its own on the way. `afresh`: names it may change step by step. */
function onlyGives(body: t.Statement, names: ReadonlySet<string>, afresh: ReadonlySet<string>): boolean {
  const all = (s: t.Statement): boolean => onlyGives(s, names, afresh);
  const isOwn = (node: t.Node): boolean => {
    const root = rootOf(node);
    return t.isIdentifier(root) && afresh.has(root.name);
  };
  if (t.isBlockStatement(body)) return body.body.every(all);
  if (t.isIfStatement(body)) return all(body.consequent) && (!body.alternate || all(body.alternate));
  if (t.isForOfStatement(body) || t.isForInStatement(body) || t.isForStatement(body)) return all(body.body);
  if (t.isVariableDeclaration(body) || t.isContinueStatement(body) || t.isBreakStatement(body)) return true;
  if (!t.isExpressionStatement(body)) return false;
  const e = unwrap(body.expression);
  if (t.isUpdateExpression(e)) return isOwn(e.argument);
  if (t.isCallExpression(e)) return t.isMemberExpression(e.callee) && LIST_CHANGES.has(memberKey(e.callee) ?? '') && isOwn(e.callee.object);
  if (!t.isAssignmentExpression(e)) return false;
  if (e.operator === '=' && (t.isIdentifier(e.left) ? names.has(e.left.name) : t.isPattern(e.left) && namesOf(e.left).every((n) => names.has(n)))) return true;
  return !t.isPattern(e.left) && isOwn(e.left);
}

/** `count = count + 1`, `count++`: the new value is made from the one before. */
function readsItself(body: t.Statement, name: string): boolean {
  let found = false;
  t.traverseFast(body, (n) => {
    if (t.isUpdateExpression(n) && t.isIdentifier(rootOf(n.argument), { name })) found = true;
    if (!t.isAssignmentExpression(n) || !t.isIdentifier(rootOf(n.left), { name })) return;
    if (n.operator !== '=') found = true;
    t.traverseFast(n.right, (x) => void (t.isIdentifier(x, { name }) && (found = true)));
  });
  return found;
}
