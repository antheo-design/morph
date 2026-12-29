import * as t from '@babel/types';
import { propLocal } from '../form/names.js';
import { freeNames } from '../form/rename.js';
import type { FormContext, FormProp, FormStep } from '../form/types.js';
import { type Bench, sameValue, says } from './bench.js';
import { Facts } from './facts.js';
import { isMoving, keptBy, leftOut, onlyValue } from './follow.js';
import { bare } from './forms.js';
import { asTyped, openReceiver, sameHanded } from './handed.js';
import type { Where } from './items.js';
import { KIND } from './kinds.js';
import type { Names } from './match.js';
import { hookOf } from './hook-parts.js';
import { hasUnread } from './module.js';
import { hookParams, usedNames } from './names.js';
import { isComponent } from './project.js';
import { isReplaced } from './read-from-rest.js';
import { drawsElement, hasPart, partOfRest, tagOf, takesProp } from './radix-words.js';
import { quote } from './say.js';
import type { Scope, UnitScope } from './scope.js';
import { shapeOf } from './shape.js';
import { differs, type Found, OK, open } from './sheet.js';
import type { Term } from './term.js';

type StepOf<K extends FormStep['kind']> = Extract<FormStep, { kind: K }>;

/** A context, with the file that declares it. */
interface Declares {
  context: FormContext;
  file: UnitScope;
}

/** What a name stands for when it is a constant that holds a value written out, here or in the file it is imported from. */
function behind(code: t.Expression | null, file: UnitScope): { code: t.Expression | null; file: UnitScope } {
  for (let i = 0; i < 8 && code; i++) {
    const at = bare(code);
    const found = t.isIdentifier(at) ? file.declaration(at.name) : null;
    if (!found?.node || !t.isExpression(found.node)) break;
    [code, file] = [found.node, found.home];
  }
  return { code, file };
}

/**
 * Compares what a component or hook declares: its props, state, refs, hooks and contexts, and what a parent reaches.
 * Every declaration of either side ends on the sheet, also when nothing on the other side stands for it.
 */
export class DeclarationCheck {
  private readonly a: Scope;
  private readonly bs: Scope;
  private readonly at: { a: Where; b: Where };
  private readonly used: { a: ReadonlySet<string>; b: ReadonlySet<string> };

  constructor(
    private readonly b: Bench,
    private readonly names: Names,
  ) {
    this.a = b.link.a.scope;
    this.bs = b.link.b.scope;
    this.at = { a: b.items.start(this.a), b: b.items.start(this.bs) };
    this.used = { a: usedNames(this.a.of), b: usedNames(this.bs.of) };
  }

  /** The parts everything else rests on. Must run first: it settles what a prop is when a parent leaves it out. */
  check(): void {
    if (isComponent(this.a.of) && isComponent(this.bs.of)) this.props();
    else this.params();
    this.state();
    this.refs();
    this.hooks();
    this.contexts();
    this.exposed();
    this.kept();
    this.listeners();
  }

  private steps<K extends FormStep['kind']>(scope: Scope, ...kinds: K[]): StepOf<K>[] {
    return scope.steps.filter((s): s is StepOf<K> => (kinds as string[]).includes(s.kind));
  }

  /** The step of the output that stands for a name of React. */
  private partner(name: string): FormStep | undefined {
    const own = this.names.pairs.get(name);
    return own === undefined ? undefined : this.bs.steps.find((s) => ('name' in s && s.name === own) || ('names' in s && s.names.includes(own)));
  }

  /** Whether a side does anything with a prop: code knows it by its local name, a slot by its public one. */
  private uses(side: 'a' | 'b', p: FormProp): boolean {
    return this.used[side].has(propLocal(p.name)) || this.used[side].has(p.name);
  }

  private paired(name: string): void {
    const by = this.names.by.get(name);
    if (by) this.b.kit.by(by);
  }

  /** Something the output does not seem to do. Where part of it could not be read, it may be done there. */
  private unseen(reason: string): Found {
    return hasUnread(this.bs.of, this.bs.file.unit) ? open(`${reason} Part of ${says(this.b).output} could not be read, and it may be there.`) : differs(reason);
  }

  // ---- props ----

  private props(): void {
    const { sheet, kit } = this.b;
    const { react, output } = says(this.b);
    const [a, b] = [this.a.of, this.bs.of];
    if (!isComponent(a) || !isComponent(b)) return;
    for (const p of a.props) {
      const q = b.props.find((x) => x.name === p.name);
      sheet.check({ id: `props/${p.name}`, about: 'props', what: `the prop \`${p.name}\` is taken, and means the same when a parent leaves it out`, react: p.at, output: q?.at ?? b.at }, () => {
        if (p.name === 'children' && this.b.restChildren) kit.by('rest-carries-children');
        if (q) return this.prop(p, q);
        if (this.uses('a', p)) {
          const reason = `${react} takes the prop \`${p.name}\`; ${output} does not declare it.`;
          // Vue puts what is not declared on the root by itself, which may be all React does with it
          return b.rest || b.fallthrough ? open(reason) : this.unseen(reason);
        }
        return b.fallthrough ? differs(`${react} takes \`${p.name}\` and does nothing with it; ${output} does not declare it, so it lands on the root element.`) : (kit.by('not-used-anywhere'), OK);
      });
    }
    const handed = partOfRest(a, this.a.file.unit);
    for (const q of b.props) {
      if (a.props.some((p) => p.name === q.name)) continue;
      sheet.check({ id: `props/${q.name}`, about: 'props', what: `the prop \`${q.name}\` is taken on both sides`, react: a.at, output: q.at }, () => {
        if (this.uses('b', q)) {
          if (handed && takesProp(handed, q.name)) return open(`${react} hands \`${q.name}\` on to ${tagOf(handed)} of Radix with the other props; ${output} takes it itself, and the checker does not know whether it comes to the same.`);
          const reason = `${output} takes a prop \`${q.name}\` that ${react} does not have.`;
          if (a.rest && this.used.a.has(a.rest)) return open(`${react} has \`${q.name}\` among the other props it hands on, and ${output} takes it by its name; the checker does not follow them one by one.`);
          return a.fallthrough ? open(reason) : differs(reason);
        }
        if (handed && !hasPart(handed, this.bs.file.unit) && takesProp(handed, q.name)) return open(`${react} hands \`${q.name}\` on to ${tagOf(handed)} of Radix, and the checker does not see what ${output} does with it.`);
        if (a.rest && isReplaced(a.view, a.rest, q.name)) return OK;
        if (a.rest && this.used.a.has(a.rest)) return differs(`${output} takes \`${q.name}\` and does nothing with it; ${react} hands it on with the other props.`);
        return kit.by('not-used-anywhere'), OK;
      });
    }
    if (a.rest || b.rest) {
      sheet.check({ id: 'props/others', about: 'props', what: 'props nobody named are gathered on both sides', react: a.at, output: b.at }, () => {
        const [ua, ub] = [!!a.rest && this.used.a.has(a.rest), !!b.rest && this.used.b.has(b.rest)];
        if (ua === ub) return ua ? OK : (kit.by('not-used-anywhere'), OK);
        const reason = `${ua ? react : output} hands on every other prop a parent gives; ${ua ? output : react} drops them.`;
        // a part without an element takes only the props it has a use for
        return ua && handed && !drawsElement(handed) && !hasPart(handed, this.bs.file.unit) ? open(`${reason} In ${react} they go to ${tagOf(handed)} of Radix, which has a use for a few of them, and the checker does not know which.`) : ua ? this.unseen(reason) : differs(reason);
      });
    }
  }

  private prop(p: FormProp, q: FormProp): Found {
    const { kit, sheet } = this.b;
    const { react, output } = says(this.b);
    const used = this.uses('a', p) || this.uses('b', q);
    if (p.markup !== q.markup && used) return open(`${p.markup ? react : output} takes markup as \`${p.name}\`, ${p.markup ? output : react} takes a value.`);
    if (!p.fallback && q.fallback) {
      // looked at wherever the prop is used: often the code only asks whether it is truthy
      return this.standsIn(this.bs, q.name, q.fallback);
    }
    if (!p.fallback) return OK;
    if (this.bs.file.unit.source === 'angular') sheet.outside.add(`No parent hands \`undefined\` to \`${p.name}\`: Angular uses a default only when the prop is left out.`);
    if (!q.fallback && this.uses('b', q)) return this.standsIn(this.a, p.name, p.fallback);
    const once = q.fallback && this.madeOnce(q.fallback, this.bs);
    const [x, y] = [this.b.items.value(p.fallback, this.at.a), once ?? (q.fallback ? this.b.items.value(q.fallback, this.at.b) : kit.undefined)];
    const same = sameValue(this.b, x, y, Facts.none, () => `when a parent leaves out \`${p.name}\`, it is ${quote(x)} in ${react} and ${quote(y)} in ${output}`, p.fallback, q.fallback ?? q.at);
    if (!same.ok) return used ? same : (kit.by('not-used-anywhere'), OK);
    if (!once) return same;
    if (this.isFollowed(p)) return open(`${react} makes the default of \`${p.name}\` again at every render, and an effect follows it; ${output} has one for good.`);
    return kit.by('default-made-once'), OK;
  }

  /** What a default holds that names a constant only this side has: `const defaultItems = []` beside the component. */
  private madeOnce(fallback: t.Expression, side: Scope): Term | null {
    const { items } = this.b;
    const name = bare(fallback);
    const named = t.isIdentifier(name) ? side.lookup(name.name) : null;
    if (named?.kind !== 'module' || !side.file.alone.has(named.name)) return null;
    const made = side.file.declaration(named.own);
    if (!made?.node || !t.isVariableDeclaration(made.statement, { kind: 'const' }) || isMoving(made.node, made.home.outside)) return null;
    return items.value(made.node as t.Expression, items.start(made.home.outside));
  }

  /** Whether an effect of React runs again for another value of a prop, itself or through what is worked out of it. */
  private isFollowed(p: FormProp): boolean {
    const names = new Set([propLocal(p.name)]);
    const reads = (code: t.Node): boolean => [...freeNames(code)].some((n) => names.has(n));
    return this.a.of.steps.some((s) => {
      if (s.kind === 'derived' && (Array.isArray(s.deps) ? s.deps.some(reads) : !s.deps && reads(s.value))) names.add(s.name);
      return s.kind === 'effect' && (s.deps === 'tracked' ? reads(s.body) : Array.isArray(s.deps) && s.deps.some(reads));
    });
  }

  /**
   * One side names a default and the other one does not: it may write `size ?? 'md'` where it uses the prop, or only ask
   * whether it is truthy. From here on the name means what was given, on both sides, and the default is put in wherever the
   * side that has it reads the name.
   */
  private standsIn(side: Scope, name: string, fallback: t.Expression): Found {
    const { kit, declared } = this.b;
    side.absent.set(name, fallback);
    const kinds = declared(kit.sym('prop', name));
    if (kinds !== null && !(kinds & KIND.null)) kit.neverNull.add(name);
    return kit.by('default-stands-in-for-undefined'), OK;
  }

  /** The arguments of a hook, by where each stands. */
  private params(): void {
    const { sheet, kit } = this.b;
    const { react, output } = says(this.b);
    const [a, b] = [this.a.of, this.bs.of];
    if (isComponent(a) || isComponent(b)) return;
    const [ps, qs] = [hookParams(a), hookParams(b)];
    for (const place of new Set([...ps.keys(), ...qs.keys()])) {
      const [p, q] = [ps.get(place), qs.get(place)];
      const name = (p ?? q)!.name;
      sheet.check({ id: `props/${place}`, about: 'props', what: `the argument \`${name}\` is the same one`, react: p?.at ?? a.at, output: q?.at ?? b.at }, () => {
        if ((p ?? q)!.whole && !(p && q)) return open(`${p ? react : output} can be called without the ${name}; ${p ? output : react} fails then.`);
        if (!p || !q) {
          if (p ? !this.used.a.has(p.name) : !this.used.b.has(q!.name)) return kit.by('not-used-anywhere'), OK;
          return differs(`${p ? react : output} takes the argument \`${name}\`; ${p ? output : react} does not.`);
        }
        this.paired(p.name);
        if (!p.fallback && q.fallback) return this.standsIn(this.bs, this.bs.common(q.name), q.fallback);
        if (!p.fallback) return OK;
        if (!q.fallback) return this.standsIn(this.a, p.name, p.fallback);
        const [x, y] = [this.b.items.value(p.fallback, this.at.a), this.b.items.value(q.fallback, this.at.b)];
        return sameValue(this.b, x, y, Facts.none, () => `when it is left out, \`${name}\` is ${quote(x)} in ${react} and ${quote(y)} in ${output}`);
      });
    }
  }

  // ---- state and refs ----

  private state(): void {
    const { sheet } = this.b;
    const { react, output } = says(this.b);
    for (const s of this.steps(this.a, 'cell', 'reducer')) {
      const o = this.partner(s.name);
      sheet.check({ id: `state/${s.name}`, about: 'state', what: `the state \`${s.name}\` starts with the same value`, react: s.at, output: o?.at }, () => {
        if (o?.kind === 'cell' || o?.kind === 'reducer') return this.start(s, o);
        return this.unmatched(s.name, this.a, `${react} keeps the state \`${s.name}\`; nothing in ${output} stands for it.`);
      });
      if (s.kind === 'reducer' && o?.kind === 'reducer') {
        sheet.check({ id: `state/${s.name}/reducer`, about: 'state', what: `the reducer of \`${s.name}\` gives the same next state`, react: s.reduce, output: o.reduce }, () => {
          const [x, y] = [this.b.items.value(s.reduce, this.at.a), this.b.items.value(o.reduce, this.at.b)];
          return sameValue(this.b, x, y, Facts.none, () => `the reducers do not give the same next state`, s.reduce, o.reduce);
        });
      }
    }
    for (const o of this.steps(this.bs, 'cell', 'reducer')) {
      if (!this.names.onlyOutput.has(o.name)) continue;
      sheet.check({ id: `state/output ${o.name}`, about: 'state', what: `the state \`${o.name}\` is on both sides`, output: o.at }, () => this.unmatched(o.name, this.bs, `${output} keeps a state \`${o.name}\` that ${react} does not have.`));
    }
  }

  /** State or a ref only one side has. What nobody looks at does no harm, and what nobody writes is just its value. */
  private unmatched(name: string, scope: Scope, reason: string): Found {
    const { kit } = this.b;
    if (!(scope === this.a ? this.used.a : this.used.b).has(name)) return kit.by('not-used-anywhere'), OK;
    if (onlyValue(scope.common(name), scope)) return kit.by('state-nobody-writes'), OK;
    return open(reason);
  }

  private start(s: StepOf<'cell' | 'reducer' | 'box'>, o: StepOf<'cell' | 'reducer' | 'box'>): Found {
    const { kit, items } = this.b;
    const { react, output } = says(this.b);
    this.paired(s.name);
    if (s.init && o.init && (isMoving(s.init, this.a) || isMoving(o.init, this.bs))) {
      // two calls for a random number give two numbers, so only the very same code will do
      const same = shapeOf(s.init, this.code(this.a)) === shapeOf(o.init, this.code(this.bs));
      return same ? OK : open(`\`${s.name}\` starts with a value that is another one each time, and the two sides do not work it out with the same code.`);
    }
    const value = (init: t.Expression | null, w: Where): Term => (init ? items.value(init, w) : kit.undefined);
    const [x, y] = [value(s.init, this.at.a), value(o.init, this.at.b)];
    const same = sameValue(this.b, x, y, Facts.none, () => `\`${s.name}\` starts as ${quote(x)} in ${react} and as ${quote(y)} in ${output}`);
    const nil = (v: Term): boolean => v.t === 'const' && (v.value === null || v.value === undefined);
    // null and undefined are two values, and most code does not tell them apart
    return !same.ok && nil(x) && nil(y) ? open(same.reason) : same;
  }

  /** Names of a scope as both sides call them, for comparing code by its shape. */
  private code(scope: Scope): (n: string) => string {
    return (n) => {
      const named = scope.lookup(n);
      return named.kind === 'module' || named.kind === 'import' || named.kind === 'global' ? scope.file.common(n) : scope.common(n);
    };
  }

  private refs(): void {
    const { sheet } = this.b;
    const { react, output } = says(this.b);
    for (const s of this.steps(this.a, 'box', 'element', 'id')) {
      const o = this.partner(s.name);
      const what = s.kind === 'box' ? `the ref \`${s.name}\` starts with the same value` : s.kind === 'id' ? `\`${s.name}\` is an id of the instance on both sides` : `the ref \`${s.name}\` is on both sides`;
      sheet.check({ id: `refs/${s.name}`, about: 'refs', what, react: s.at, output: o?.at }, () => {
        if (s.kind === 'box' && o?.kind === 'box') return this.start(s, o);
        if (o && o.kind === s.kind) return this.paired(s.name), OK;
        if (o?.kind === 'box' || o?.kind === 'element') return open(`${react} keeps ${s.kind === 'box' ? 'a value' : 'an element'} in \`${s.name}\`, ${output} ${o.kind === 'box' ? 'a value' : 'an element'}.`);
        return this.unmatched(s.name, this.a, `${react} keeps the ref \`${s.name}\`; nothing in ${output} stands for it.`);
      });
    }
    for (const o of this.steps(this.bs, 'box', 'element', 'id')) {
      if (!this.names.onlyOutput.has(o.name)) continue;
      sheet.check({ id: `refs/output ${o.name}`, about: 'refs', what: `the ref \`${o.name}\` is on both sides`, output: o.at }, () => this.unmatched(o.name, this.bs, `${output} keeps a ref \`${o.name}\` that ${react} does not have.`));
    }
  }

  // ---- hooks and contexts ----

  private hooks(): void {
    const { sheet, project, kit, items } = this.b;
    const { react, output } = says(this.b);
    const called = (s: StepOf<'hook'>, scope: Scope): string => hookOf(s.call.callee, scope.file, project);
    const word = (s: StepOf<'hook'>): string => quote(t.isIdentifier(bare(s.call.callee)) ? (bare(s.call.callee) as t.Identifier).name : 'a hook');
    const left = this.steps(this.bs, 'hook');
    for (const [i, s] of this.steps(this.a, 'hook').entries()) {
      const o = left.find((x) => called(x, this.bs) === called(s, this.a));
      if (o) left.splice(left.indexOf(o), 1);
      const callee = bare(s.call.callee);
      const hook = o && t.isIdentifier(callee) ? project.react.hook(callee.name, this.a.file) : null;
      s.call.arguments.forEach((x, n) => {
        const y = o?.call.arguments[n];
        if (hook && t.isExpression(x) && t.isExpression(y)) this.b.hands.push({ to: hook.of, name: String(n), react: { code: x, where: this.at.a }, output: { code: y, where: this.at.b }, id: `hooks/${i}/${n}`, what: word(s) });
      });
      sheet.check({ id: `hooks/${i}`, about: 'hooks', what: `${word(s)} is called with the same values and gives the same names`, react: s.at, output: o?.at }, () => {
        if (!o) return open(`${react} calls ${word(s)}; ${output} does not.`);
        const [xs, ys] = [items.value(t.arrayExpression(s.call.arguments as t.Expression[]), this.at.a), items.value(t.arrayExpression(o.call.arguments as t.Expression[]), this.at.b)];
        const same = sameValue(this.b, xs, ys, Facts.none, () => `${word(s)} is not given the same: ${react} gives ${quote(xs)}, ${output} ${quote(ys)}`, s.call, o.call);
        return same.ok ? this.taken(s, o) : same;
      });
    }
    for (const [i, o] of left.entries()) {
      sheet.check({ id: `hooks/output ${i}`, about: 'hooks', what: `${word(o)} is called on both sides`, output: o.at }, () => (o.names.every((n) => !this.used.b.has(n)) && /^(import )?@ui-sdk/.test(called(o, this.bs)) ? (kit.by('not-used-anywhere'), OK) : open(`${output} calls ${word(o)}; ${react} does not.`)));
    }
    for (const s of this.steps(this.a, 'context')) {
      const o = this.partner(s.name);
      sheet.check({ id: `context/${s.name}`, about: 'context', what: `\`${s.name}\` comes from the same context`, react: s.at, output: o?.at }, () => {
        if (o?.kind !== 'context') return this.unmatched(s.name, this.a, `${react} reads the context \`${s.context}\`; ${output} does not.`);
        this.paired(s.name);
        if (project.context(s.context, this.a.file) !== project.context(o.context, this.bs.file)) return differs(`${react} reads \`${s.name}\` from \`${s.context}\`, ${output} from \`${o.context}\`.`);
        return this.fallbackOf(s.context, o.context);
      });
    }
    for (const o of this.steps(this.bs, 'context')) {
      if (this.names.onlyOutput.has(o.name)) sheet.check({ id: `context/output ${o.name}`, about: 'context', what: `\`${o.name}\` is read from a context on both sides`, output: o.at }, () => this.unmatched(o.name, this.bs, `${output} reads the context \`${o.context}\`; ${react} does not.`));
    }
  }

  /** The names taken out of what a hook gives stand for each other only when they are the same part of it. */
  private taken(s: StepOf<'hook'>, o: StepOf<'hook'>): Found {
    const { react, output } = says(this.b);
    const [a, b] = [partsTaken(s, this.a), partsTaken(o, this.bs)];
    for (const [name, part] of a) {
      const own = this.names.pairs.get(name);
      const other = own === undefined ? undefined : b.get(own);
      if (other === undefined) continue;
      if (other !== part) return differs(`\`${name}\` is ${quote(part || 'the whole result')} in ${react} and ${quote(other || 'the whole result')} in ${output}.`);
      this.paired(name);
    }
    return OK;
  }

  /** Where a context is declared, as a component of one side knows it. */
  private declares(name: string, scope: Scope): Declares | undefined {
    const { project } = this.b;
    const files = [scope.file, ...(scope === this.a ? project.react.files : project.output.files)];
    const own = project.context(name, scope.file);
    return files.flatMap((file) => file.unit.contexts.map((context) => ({ context, file }))).find(({ context, file }) => project.context(context.name, file) === own);
  }

  private fallbackOf(a: string, b: string): Found {
    const { kit, items } = this.b;
    const [x, y] = [this.declares(a, this.a), this.declares(b, this.bs)];
    if (!x || !y) {
      this.b.sheet.outside.add(`The context \`${a}\` has the same default on both sides: it was not among the files handed in.`);
      return OK;
    }
    const value = (at: Declares): Term => {
      const { code, file } = behind(at.context.fallback, at.file);
      return code ? items.value(code, items.start(file.outside)) : kit.undefined;
    };
    const [v, w] = [value(x), value(y)];
    const { react, output } = says(this.b);
    const same = sameValue(this.b, v, w, Facts.none, () => `outside a provider \`${a}\` is ${quote(v)} in ${react} and ${quote(w)} in ${output}`);
    const nil = (z: Term): boolean => z.t === 'const' && (z.value === null || z.value === undefined);
    // what stands behind the name of an import or of a constant is not in sight, so it may be the same
    const hidden = [v, w].some((z) => z.t === 'sym' && (z.role === 'import' || z.role === 'module'));
    return !same.ok && (hidden || (nil(v) && nil(w))) ? open(same.reason) : same;
  }

  private contexts(): void {
    const { sheet, project, kit, items } = this.b;
    const { react, output } = says(this.b);
    const all = (scope: Scope): Map<string, StepOf<'provide'>> => new Map(this.steps(scope, 'provide').map((s) => [project.context(s.context, scope.file), s]));
    const [as, bs] = [all(this.a), all(this.bs)];
    for (const name of new Set([...as.keys(), ...bs.keys()])) {
      const [s, o] = [as.get(name), bs.get(name)];
      if (s && o) this.b.hands.push({ to: name, name: '', react: { code: s.value, where: this.at.a }, output: { code: o.value, where: this.at.b }, id: `context/provides ${name}`, what: `everything inside \`${name}\`` });
      sheet.check({ id: `context/provides ${name}`, about: 'context', what: `everything inside finds the same in \`${name}\``, react: s?.at, output: o?.at }, () => {
        if (!s || !o) return differs(`${s ? react : output} gives everything inside a \`${(s ?? o)!.context}\`; ${s ? output : react} does not.`);
        const value = (p: StepOf<'provide'>, w: Where): Term => {
          const v = items.value(p.value, w);
          return p.given ? kit.choice(items.value(p.given, w), v, kit.undefined) : v;
        };
        const [x, y] = [value(s, this.at.a), value(o, this.at.b)];
        const declared = this.declares(s.context, this.a);
        if (declared) asTyped(this.b, 'context', declared.context.type, declared.file.unit, x, y);
        const to = openReceiver(this.b, `whoever reads the context \`${name}\``, s.value, o.value);
        return sameHanded(this.b, x, y, Facts.none, to, `context/provides ${name}`, () => `\`${name}\` is not the same for what stands inside: ${react} gives ${quote(x)}, ${output} ${quote(y)}`);
      });
    }
  }

  // ---- what a parent reaches ----

  private exposed(): void {
    const { sheet, items, kit } = this.b;
    const { react, output } = says(this.b);
    const [a, b] = [this.a.of, this.bs.of];
    if (!isComponent(a) || !isComponent(b)) return;
    const [s, o] = [this.steps(this.a, 'expose').at(-1), this.steps(this.bs, 'expose').at(-1)];
    // what is handed out reaches a parent, whether or not the form also says that a ref is passed on
    const reached = (c: typeof a, scope: Scope, given: typeof s): string | null => (given || c.forwards === 'expose' ? 'expose' : c.forwards === null ? null : scope.common(c.forwards));
    const [x, y] = [reached(a, this.a, s), reached(b, this.bs, o)];
    if (x === null && y === null) return;
    sheet.check({ id: 'expose', about: 'expose', what: "a parent's ref reaches the same thing", react: a.at, output: b.at }, () => {
      if (x === y && !s === !o) return OK;
      if (x === y) return open('one of the two sides says that a parent reaches functions it hands out, and does not say which.');
      const thing = (n: string | null): string => (n === null ? 'nothing' : n === 'expose' ? 'the functions it hands out' : `\`${n}\``);
      const reason = `a parent's ref reaches ${thing(x)} in ${react} and ${thing(y)} in ${output}.`;
      // reaching more than React offers does no harm to code that was written against the React component
      return x === null ? open(reason) : differs(reason);
    });
    if (!s || !o) return;
    const members = (e: StepOf<'expose'>, w: Where): Map<string, Term> => {
      const v = items.value(e.members, w);
      return new Map(v.t === 'record' ? v.entries.map((m) => [m.key ? quote(m.key) : '...', m.value]) : [['...', v]]);
    };
    const [ma, mb] = [members(s, this.at.a), members(o, this.at.b)];
    for (const key of new Set([...ma.keys(), ...mb.keys()])) {
      sheet.check({ id: `expose/${key.replace(/[`']/g, '')}`, about: 'expose', what: `${key} does the same for a parent`, react: s.at, output: o.at }, () => {
        const [v, w] = [ma.get(key), mb.get(key)];
        if (!v || !w) return differs(`${v ? react : output} hands ${key} to a parent; ${v ? output : react} does not.`);
        const old = [...leftOut(s.members, this.a, new Set(s.deps === 'mount' || !s.deps ? [] : s.deps.map((d) => shapeOf(d, (n) => this.a.common(n)))))];
        if (s.deps && old.length) return open(`${react} hands out functions that keep the old ${listed(old)}: the dependency list leaves it out.`);
        return sameHanded(this.b, v, w, Facts.none, openReceiver(this.b, 'whoever holds a ref to the component', s.members, o.members), `expose/${key}`, () => `${key} does not do the same for a parent`);
      });
    }
    if (s.deps) kit.by('memo-follows-its-reads');
  }

  // ---- memos and callbacks ----

  /** Whether what a dependency list leaves out, or what is worked out once, is the same on both sides. */
  private kept(): void {
    const { sheet, kit } = this.b;
    const { react, output } = says(this.b);
    const seen = new Set<string>();
    const row = (s: StepOf<'derived' | 'function'>, o: StepOf<'derived' | 'function'> | undefined): void => {
      const about = s.kind === 'derived' ? 'derived' : 'functions';
      const entry = { id: `${about}/${s.name}/follows`, about, what: `\`${s.name}\` follows the same values`, react: s.at, output: o?.at } as const;
      const [x, y] = [keptBy(s, this.a), o ? keptBy(o, this.bs) : null];
      if (!s.deps && !y?.size) return;
      sheet.check(entry, () => {
        const old = [...x.keys()].filter((k) => !/^(derived|taken|function):/.test(k));
        if (!x.size && !y?.size) return kit.by('memo-follows-its-reads'), OK;
        if (y && x.size === y.size && [...x].every(([k, v]) => y.get(k) === v)) return OK;
        if (!x.size) return differs(`${output} works out \`${o!.name}\` once, when it is set up, so it keeps the first ${listed([...y!.keys()].filter((k) => !/^(derived|taken|function):/.test(k)))}; ${react} follows it.`);
        return open(`${react} keeps \`${s.name}\` with the old ${listed(old)}: its dependency list leaves that out. ${output} ${o ? 'follows it' : 'has nothing of that name'}.`);
      });
    };
    for (const s of this.steps(this.a, 'derived', 'function')) {
      const o = this.partner(s.name);
      if (o) seen.add('name' in o ? o.name : '');
      row(s, o?.kind === 'derived' || o?.kind === 'function' ? o : undefined);
    }
  }

  /**
   * React makes a function of the component anew on every render. A listener it took away in a later render than the one
   * it added it in is another function, and stays. The other frameworks have one function for good.
   */
  private listeners(): void {
    const { sheet } = this.b;
    const { react, output } = says(this.b);
    if (this.a.file.unit.source !== 'react' || !this.bs.file.live) return;
    const functions = new Map(this.steps(this.a, 'function').map((s) => [s.name, s]));
    const given = (code: t.Node, method: RegExp): Set<string> => {
      const out = new Set<string>();
      t.traverseFast(code, (n) => {
        if (!t.isCallExpression(n) && !t.isOptionalCallExpression(n)) return;
        const callee = bare(n.callee);
        const name = t.isMemberExpression(callee) || t.isOptionalMemberExpression(callee) ? (t.isIdentifier(callee.property) ? callee.property.name : '') : '';
        if (method.test(name)) for (const x of n.arguments) if (t.isIdentifier(bare(x)) && functions.has((bare(x) as t.Identifier).name)) out.add((bare(x) as t.Identifier).name);
      });
      return out;
    };
    const taken = new Map<string, t.Node>();
    for (const s of this.a.steps) {
      const code = s.kind === 'effect' ? s.body : s.kind === 'function' ? s.node : null;
      if (!code) continue;
      const added = given(code, /^(add|on|observe|subscribe|listen)/);
      for (const name of given(code, /^(remove|off$|un[a-z])/)) if (!added.has(name) && !functions.get(name)!.deps) taken.set(name, code);
    }
    for (const [name, code] of taken) {
      sheet.check({ id: `functions/${name}/the same one`, about: 'functions', what: `\`${name}\` is the function that was added when it is taken away`, react: code }, () =>
        open(`${react} makes a new \`${name}\` on every render, so taking it away can miss the one that was added; ${output} always has the same one.`),
      );
    }
  }
}

const listed = (keys: readonly string[]): string => keys.map((k) => `\`${k.slice(k.indexOf(':') + 1)}\``).join(' and ');

/** Which part of a hook's result each name is. */
export function partsTaken(s: StepOf<'hook'>, scope: Scope): Map<string, string> {
  const out = new Map<string, string>();
  const visit = (p: t.Node, path: string): void => {
    if (t.isIdentifier(p)) out.set(p.name, path);
    else if (t.isAssignmentPattern(p)) visit(p.left, `${path} ?? ${shapeOf(p.right, (n) => scope.file.common(n))}`);
    else if (t.isArrayPattern(p)) p.elements.forEach((e, i) => e && visit(t.isRestElement(e) ? e.argument : e, `${path}[${t.isRestElement(e) ? '...' : ''}${i}]`));
    else if (t.isObjectPattern(p)) {
      const named = p.properties.flatMap((x) => (t.isObjectProperty(x) && !x.computed ? [t.isIdentifier(x.key) ? x.key.name : t.isStringLiteral(x.key) ? x.key.value : '?'] : []));
      for (const x of p.properties) {
        if (t.isRestElement(x)) visit(x.argument, `${path}.(without ${named.join()})`);
        else visit(x.value, `${path}.${!x.computed && t.isIdentifier(x.key) ? x.key.name : shapeOf(x.key)}`);
      }
    }
  };
  if (s.pattern) visit(s.pattern, '');
  // a reader may name a part of a result without a pattern
  for (const n of s.names) if (!out.has(n)) out.set(n, s.pattern ? `? ${n}` : '');
  return out;
}
