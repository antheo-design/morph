import * as t from '@babel/types';
import type { At, FormHook, FormStep } from '../form/types.js';
import { type Bench, says } from './bench.js';
import { partsTaken } from './declarations.js';
import { Facts } from './facts.js';
import { onlyValue } from './follow.js';
import { bare } from './forms.js';
import type { Where } from './items.js';
import { KIND, kindsOf } from './kinds.js';
import { hookParams } from './names.js';
import { isComponent, type Owner } from './project.js';
import { quote } from './say.js';
import type { Scope } from './scope.js';
import { differs, type Found, OK, open, type Sheet } from './sheet.js';
import { everyPart, type Term } from './term.js';

/**
 * When a value is another one than before, which is not the same question as what it does. React makes a function anew on
 * every render; Vue, Svelte and Angular have one for good. The two do the same when they are called, and still an effect of
 * a child that lists the function starts over in React each time the parent renders, and never in the others.
 *
 * So whoever runs an effect again for something it was given says so here (`Notice`), and everyone who gives it that
 * (`Handing`) has to give another one at the same moments on both sides. What was only passed on is asked of the next one.
 */

/** What makes a value another one. */
export interface Triggers {
  /** a new one after every render, whatever changed */
  every: boolean;
  /** values by the name they are written as; the names are those of `State.still` */
  values: Map<string, Term>;
  /** some of those named above are only read on some ways through */
  maybe: ReadonlySet<string>;
  /** functions from outside that are called while the framework follows reads: what they read counts too, and is not in sight */
  inside?: readonly Term[];
}

/** Something from outside that an effect runs again for, when running it once more can be noticed. */
export interface Notice {
  role: 'prop' | 'rest' | 'context' | 'hook';
  /** the name both sides know it by, and the member of it that counts */
  name: string;
  path: readonly string[];
  /** the effect, and who has it */
  at: At;
  who: string;
  /** a second run surely shows: it calls something */
  shows: boolean;
}

/** Something a component or hook gives to others, on both sides. */
export interface Handing {
  /** the React component or hook that takes it, or the context it is put in */
  to: Owner | string;
  /** the prop's name, or where in a hook's arguments it stands; `...` for a spread, empty for all a context or hook gives */
  name: string;
  react: { code: t.Expression; where: Where };
  output: { code: t.Expression; where: Where };
  id: string;
  what: string;
}

type Step<K extends FormStep['kind']> = Extract<FormStep, { kind: K }>;

/** When the values some code gives are other ones than before. `path` is the member of them that counts. */
export function newWhen(b: Bench, codes: readonly t.Expression[], where: Where, path: readonly string[] = []): Triggers {
  const { kit, items } = b;
  const { scope } = where;
  const out: Triggers = { every: false, values: new Map(), maybe: new Set() };
  const live = scope.file.live;

  const add = (code: t.Expression, members: readonly string[], depth: number): void => {
    const node = bare(code);
    // a name of a row or slot is a value of its own, whatever the component calls so
    const named = t.isIdentifier(node) && depth < 8 && !where.env.find(node.name) ? scope.lookup(node.name) : null;
    const step = named && (named.kind === 'derived' || named.kind === 'function') ? scope.steps.find((s): s is Step<'derived' | 'function'> => (s.kind === 'derived' || s.kind === 'function') && s.name === (node as t.Identifier).name) : undefined;
    if (named && (['element', 'box', 'id', 'import', 'module', 'dispatch', 'global'].includes(named.kind) || (named.kind === 'cell' && onlyValue(named.name, scope)))) return kit.by('constant-dependency');
    if (named?.kind === 'function') {
      // a function a component keeps is one and the same; React makes a new one each time unless told otherwise
      const kept = step?.kind === 'function' ? step.deps : undefined;
      if (live || kept === 'mount') return kit.by('constant-dependency');
      if (kept) return kept.forEach((d) => add(d, [], depth + 1));
      out.every = true;
      return;
    }
    if (members.length && step?.kind === 'derived' && !step.deps && !live) return add(step.value, members, depth + 1);
    if (members.length && t.isObjectExpression(node)) {
      const own = node.properties.find((p) => !t.isSpreadElement(p) && !p.computed && (t.isIdentifier(p.key, { name: members[0]! }) || t.isStringLiteral(p.key, { value: members[0]! })));
      if (t.isObjectProperty(own) && t.isExpression(own.value) && node.properties.every((p) => !t.isSpreadElement(p))) return add(own.value, members.slice(1), depth + 1);
    }
    const whole = items.value(code, where);
    const value = members.reduce((x, m) => kit.get(x, kit.const(/^\d+$/.test(m) ? Number(m) : m)), whole);
    const fresh = value.t === 'list' || value.t === 'record' || value.t === 'lambda' || value.t === 'closure' || (value.t === 'call' && !!(kindsOf(value, b.declared) & (KIND.object | KIND.function)));
    if (fresh) {
      // an object worked out while rendering is another one each time, unless a memo keeps it
      const kept = step?.kind === 'derived' ? step.deps : undefined;
      if (kept === 'mount') return kit.by('constant-dependency');
      if (kept) return kept.forEach((d) => add(d, [], depth + 1));
      if (!live || !step) {
        out.every = true;
        return;
      }
      // a computed value is worked out again when something it read changed
      const reads: Term[] = [];
      everyPart(whole, (x) => void (x.t === 'sym' && ['cell', 'prop', 'context', 'hook', 'rest'].includes(x.role) && reads.push(x)));
      if (reads.length) return reads.forEach((x) => x.t === 'sym' && out.values.set(`${x.role}:${x.name}`, x));
    }
    if (value.t === 'const') return kit.by('constant-dependency');
    // `const queryGiven = $derived(query)`: following it is following `query` itself, but only for another value
    if (live && step?.kind === 'derived' && !step.deps && value.t === 'sym' && value.moment === '' && ['cell', 'prop', 'context', 'hook'].includes(value.role)) return void out.values.set(`${value.role}:${value.name}`, value);
    const key = named && !members.length && ['cell', 'prop', 'context', 'hook', 'rest', 'derived'].includes(named.kind) ? `${named.kind}:${named.name}` : `value:${value.id}`;
    out.values.set(key, value);
  };
  codes.forEach((c) => add(c, path, 0));
  return out;
}

/** What makes the value of one side another one and not that of the other. */
export function different({ comparer, link, kit }: Bench, ta: Triggers, tb: Triggers): { key: string; term: Term; onlyReact: boolean }[] {
  const has = (term: Term, all: Triggers): boolean => [...all.values.values()].some((v) => v === term || comparer.values(v, term, Facts.none, link).same);
  const missing = [...ta.values].filter(([k, v]) => !(tb.values.has(k) && !tb.maybe.has(k)) && !has(v, { ...tb, values: new Map([...tb.values].filter(([x]) => !tb.maybe.has(x))) }));
  const extra = [...tb.values].filter(([k, v]) => !ta.values.has(k) && !has(v, ta));
  if (ta.values.size > 1 && !missing.length && !extra.length) kit.by('dependencies-are-a-set');
  return [...missing.map(([key, term]) => ({ key, term, onlyReact: true })), ...extra.map(([key, term]) => ({ key, term, onlyReact: false }))];
}

/** Whether a prop is one a parent listens to, by the name both sides know it by. */
export function isListenerProp(name: string, scope: Scope): boolean {
  const named = scope.lookup(name);
  return named?.kind === 'prop' && named.prop?.listener === true;
}
export const isListener = (term: Term, scope: Scope): boolean => term.t === 'sym' && term.role === 'prop' && isListenerProp(term.name, scope);

/** The things from outside in a value that make it another one when they are: `actions.save` of the prop `actions`. */
export function fromOutside(b: Bench, value: Term): Pick<Notice, 'role' | 'name' | 'path'>[] {
  const out: Pick<Notice, 'role' | 'name' | 'path'>[] = [];
  const visit = (x: Term): void => {
    const path: string[] = [];
    let at = x;
    while (at.t === 'get' && at.key.t === 'const') {
      path.unshift(String(at.key.value));
      at = at.object;
    }
    if (at.t === 'sym' && (at.role === 'prop' || at.role === 'rest' || at.role === 'context' || at.role === 'hook')) {
      // a text or a number is the same one again when it says the same
      if (kindsOf(x, b.declared) & (KIND.object | KIND.function)) out.push(at.role === 'rest' ? { role: 'prop', name: path[0] ?? '...', path: path.slice(1) } : { role: at.role, name: at.name, path });
    } else if (x.t === 'choice') [x.test, x.yes, x.no].forEach(visit);
    else if (x.t === 'op') x.args.forEach(visit);
  };
  visit(value);
  return out;
}

/** What one component or hook has to do with it. */
export interface Renewing {
  bench: Bench;
  sheet: Sheet;
}

/** Asks everyone who gives something an effect runs again for whether it is another one at the same moments. */
export function settleRenewed(parties: ReadonlyMap<Owner, Renewing>): void {
  const queue = [...parties].flatMap(([owner, { bench }]) => bench.notices.map((notice) => ({ owner, notice })));
  const met = new Set<string>();
  const ids = new Map([...parties.keys()].map((o, i) => [o, i]));
  for (let next = queue.shift(); next; next = queue.shift()) {
    const { owner, notice } = next;
    const key = [ids.get(owner), notice.role, notice.name, ...notice.path].join(' ');
    if (met.has(key)) continue;
    met.add(key);
    const { bench, sheet } = parties.get(owner)!;
    const wanted = givers(owner, bench, notice);
    let found = false;
    for (const [other, party] of parties) {
      for (const h of party.bench.hands) {
        const path = wanted.find((w) => w.to === h.to && (w.name === h.name || h.name === '...'));
        if (!path) continue;
        found = true;
        const members = h.name === '...' ? [path.name, ...path.path] : path.path;
        for (const more of ask(party, h, members, notice)) queue.push({ owner: other, notice: { ...notice, ...more } });
      }
    }
    // which function listens is not seen on the other side, and the effect says so itself (effects.ts)
    if (!found && notice.role === 'prop' && (isComponent(owner) ? owner.exported : true) && !(notice.path.length === 0 && isListenerProp(notice.name, bench.link.b.scope))) {
      sheet.outside.add(`${isComponent(owner) ? 'A parent' : 'Whoever calls the hook'} gives another ${quote([notice.name, ...notice.path].join('.'))} at the same moments on both sides: ${notice.who} runs an effect again for it (${notice.at.file}:${notice.at.line}).`);
    }
  }
}

/** Where something that is noticed can come from: the place in a component's props, a hook's arguments, a context, what a hook gives back. */
function givers(owner: Owner, b: Bench, { role, name, path }: Notice): { to: Owner | string; name: string; path: readonly string[] }[] {
  const scope = b.link.a.scope;
  if (role === 'prop' || role === 'rest') {
    if (isComponent(owner)) return [{ to: owner, name, path }];
    const place = [...hookParams(owner)].find(([, p]) => p.name === name)?.[0].split('.');
    return place ? [{ to: owner, name: place[0]!, path: [...place.slice(1), ...path] }] : [];
  }
  for (const s of scope.steps) {
    if (role === 'context' && s.kind === 'context' && scope.common(s.name) === name) return [{ to: b.project.context(s.context, scope.file), name: '', path }];
    if (role !== 'hook' || s.kind !== 'hook') continue;
    const part = [...partsTaken(s, scope)].find(([n]) => scope.common(n) === name)?.[1];
    const callee = bare(s.call.callee);
    const hook = part !== undefined && t.isIdentifier(callee) ? b.project.react.hook(callee.name, scope.file)?.of : undefined;
    if (hook) return [{ to: hook, name: '', path: [...(part!.match(/[\w$]+/g) ?? []), ...path] }];
  }
  return [];
}

/** Whether one giver gives another one at the same moments, and what that hangs on further out. */
function ask({ bench: b, sheet }: Renewing, h: Handing, path: readonly string[], notice: Notice): Pick<Notice, 'role' | 'name' | 'path'>[] {
  const on: Pick<Notice, 'role' | 'name' | 'path'>[] = [];
  const { react, output } = says(b);
  const member = [...(h.name === '...' || /^\d*$/.test(h.name) ? [] : [h.name]), ...path].join('.');
  const thing = member ? quote(member) : 'the value';
  const another = member ? `another ${thing}` : 'another value';
  sheet.check({ id: `${h.id}${path.length ? `/${path.join('.')}` : ''}/another one`, about: 'effects', what: `${h.what} is given ${another} at the same moments`, react: h.react.code, output: h.output.code }, (): Found => {
    const [ta, tb] = [newWhen(b, [h.react.code], h.react.where, path), newWhen(b, [h.output.code], h.output.where, path)];
    for (const v of [...ta.values.values(), ...tb.values.values()]) on.push(...fromOutside(b, v));
    const again = `and ${quote(notice.who)} runs its effect again each time (${notice.at.file}:${notice.at.line})`;
    const say = notice.shows ? differs : open;
    if (ta.every && tb.every) {
      if (!b.link.b.scope.file.live) return OK;
      return open(`both sides make ${thing} anew when ${quote(b.owner.name)} renders, ${again}, and the two do not always render at the same moments.`);
    }
    if (ta.every) return say(`${react} makes ${thing} anew whenever ${quote(b.owner.name)} renders, ${again}; ${output} ${tb.values.size ? `gives another one only when ${[...tb.values.values()].map((v) => quote(v)).join(' or ')} changes` : 'always gives the same one'}.`);
    if (tb.every) return open(`${output} makes ${thing} anew whenever ${quote(b.owner.name)} renders, ${again}; ${react} does not.`);
    const [first] = different(b, ta, tb);
    if (!first) return OK;
    return (tb.maybe.has(first.key) ? open : say)(`${first.onlyReact ? react : output} gives ${another} when ${quote(first.term)} changes, ${again}; ${first.onlyReact ? output : react} does not.`);
  });
  return on;
}

/** What a hook gives back goes to whoever calls it. */
export function handsBack(b: Bench, hook: FormHook, x: t.Expression, y: t.Expression, a: Where, o: Where): void {
  b.hands.push({ to: hook, name: '', react: { code: x, where: a }, output: { code: y, where: o }, id: 'returns', what: `the code that calls ${quote(hook.name)}` });
}
