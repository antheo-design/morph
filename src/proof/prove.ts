import * as t from '@babel/types';
import type { Obligation, ProofReport } from '../form/proof-types.js';
import type { At, FormComponent, FormNode, FormProp, FormStep, FormUnit } from '../form/types.js';
import { withoutBoxes } from './boxed-hooks.js';
import { type Bench, found, sameValue, says } from './bench.js';
import { type Party, settleClaims } from './claims.js';
import type { Closure } from './closure.js';
import { Comparer } from './compare.js';
import { DeclarationCheck, partsTaken } from './declarations.js';
import { inside } from './edges.js';
import { EffectCheck } from './effects.js';
import { Facts } from './facts.js';
import { amongTheRest, asChildSnippet, type Landed, undeclaredOnRoot, withFallthrough, withNamedOnRoot } from './fallthrough.js';
import { bare } from './forms.js';
import { openReceiver, sameHanded } from './handed.js';
import { Items } from './items.js';
import { checkKept } from './kept.js';
import { KIND, NIL } from './kinds.js';
import { Kit, Unfollowed, whyOpen } from './kit.js';
import { settleLooks } from './looks.js';
import { matchNames, type Names } from './match.js';
import { neededToRender } from './needed.js';
import { ModuleCheck } from './module.js';
import { withNewestRefs } from './newest-refs.js';
import { hookOf, withWholeHooks } from './hook-parts.js';
import { hearsLeavesOnly, hookParams, usedNames } from './names.js';
import { checkOrder } from './order.js';
import { type Called, isComponent, type Owner, type Pair, type Placed, Project } from './project.js';
import { withPickedTags } from './picked-tags.js';
import { withGathered } from './gathered.js';
import { placeOf, withNamedReads } from './read-from-rest.js';
import { inRadixWords } from './radix-words.js';
import { quote } from './say.js';
import { withContent } from './rest-children.js';
import { handsBack, type Renewing, settleRenewed } from './renewed.js';
import { Scope } from './scope.js';
import { onPhone } from './phone/index.js';
import { type Doubt, type Found, OK, open, Sheet } from './sheet.js';
import { checkStandIns } from './stand-ins.js';
import type { Path, State } from './state.js';
import type { Term } from './term.js';
import { declaredIn, Types } from './types.js';
import { aloneOn, type Draft, settleUses, usesOf } from './uses.js';
import { ViewCheck } from './view.js';
import { withSameArguments } from './whole-arguments.js';

type Target = ProofReport['target'];

export interface ProveOptions {
  /** what a sentence calls the two sides: "the original" and "the new file" where neither is React, for example */
  called?: Called;
}

/**
 * Compares a React file, read into the neutral form, with its converted files, part by part. One report for every
 * component and hook. It never sees which compiler made the output; it only knows the two forms.
 */
export function prove(originals: readonly FormUnit[], written: readonly FormUnit[], { called }: ProveOptions = {}): ProofReport[] {
  const { react: named, output: worded } = inRadixWords(originals, withoutBoxes(originals, written));
  // (a component may have another name on the other side: `Row` of Card.tsx is CardRow.vue)
  const pairs = named.some((u) => u.components.some((c) => c.rest)) || worded.some((u) => u.components.some((c) => c.rest)) ? new Project(named, worded, called).components.map((p) => [placeOf(p.react.file.unit, p.react.of), placeOf(p.output.file.unit, p.output.of)] as const) : [];
  const output = withNamedReads(worded, named, pairs.map(([a, b]) => [b, a]));
  const react = withNamedReads(withGathered(withPickedTags(named, output), output), output, pairs);
  const target = output[0]?.source;
  if (!target || target === 'react') throw new Error('Proof compares React files with the files of another framework; none were given.');
  const phone = target === 'react-native' ? onPhone(react, output) : null;
  const project = phone ? new Project(phone.react, phone.output, called) : new Project(react, output, called);
  const drafts = new Map<Owner, Draft & Party & Renewing>([...project.components, ...project.hooks].map((p) => [p.react.of, { ...compare(p, project), uses: usesOf(p.react, project.react) }]));
  settleClaims(drafts);
  settleRenewed(drafts);
  settleLooks(drafts);
  settleUses(drafts);
  for (const { sheet } of drafts.values()) for (const sentence of phone?.outside ?? []) sheet.outside.add(sentence);
  return [...[...drafts].map(([of, { sheet }]) => report(of.name, target, sheet)), ...aloneOn(project, target)];
}

function report(component: string, target: Target, sheet: Sheet): ProofReport {
  const obligations = sheet.obligations();
  const has = (v: Obligation['verdict']): boolean => obligations.some((o) => o.verdict === v);
  return { component, target, verdict: has('differs') ? 'differs' : has('open') || !obligations.length ? 'open' : 'proved', obligations, outside: [...sheet.outside] };
}

/** Compares one component or hook with the one that stands for it. */
function compare(pair: Pair, project: Project): Party & Renewing {
  const both = isComponent(pair.output.of) && isComponent(pair.react.of);
  /** what a framework puts on the root by itself, written down on the side where it does so */
  const land = (side: Placed<Owner>, other: Placed<Owner>): Landed => withNamedOnRoot(side.of as FormComponent, other.of as FormComponent, side.file.unit.source);
  const onRoot = both ? { react: land(pair.react, pair.output), output: land(pair.output, pair.react) } : null;
  const through = onRoot ? withFallthrough(onRoot.output.of, pair.react.of as FormComponent) : pair.output.of;
  // the React side is a Vue file when it is the original that another framework's file was written from
  const original = onRoot ? withFallthrough(onRoot.react.of, pair.output.of as FormComponent) : pair.react.of;
  const written = both ? withContent(original as FormComponent, through as FormComponent, { react: pair.react.file.unit, output: pair.output.file.unit }) : null;
  const content = written?.react ?? null;
  const given = { react: content?.of ?? original, output: written?.output ?? through };
  const { react: own, output: other } = !isComponent(given.react) && !isComponent(given.output) ? withSameArguments(given.react, given.output) : given;
  const whole = withWholeHooks(pair.react.file.live ? own : withNewestRefs(own, other), other, (s, isReact) => hookOf(s.call.callee, (isReact ? pair.react : pair.output).file, project));
  const { output: of } = whole;
  const react: Placed<Owner> = { file: pair.react.file, of: whole.react };
  const output: Placed<Owner> = { file: pair.output.file, of };
  const names = matchNames(react.of, of);
  if (!isComponent(react.of) && !isComponent(of)) matchParams(react.of, of, names);

  const kit = new Kit();
  const [a, b] = [new Scope(react.file, react.of), new Scope(output.file, of, names.common)];
  const types = new Types(react.file.unit);
  const rows = new Map<string, Term>();
  const declared = declaredIn(a, types, rows);
  const comparer = new Comparer(kit, declared);
  comparer.fromHooks = fromHooks(a, project);
  comparer.alone = new Set([...names.onlyReact, ...[...names.onlyOutput].map((n) => b.common(n)), ...project.importsOfOwn()]);
  const doubts: Doubt[] = onRoot ? [...undeclaredOnRoot(onRoot.output.left, pair.output.file.says), ...undeclaredOnRoot(onRoot.react.left, pair.react.file.says)] : [];
  if (isComponent(react.of) && isComponent(of)) doubts.push(...amongTheRest(react.of, of, { react: react.file.says, output: output.file.says }), ...asChildSnippet(react.of, of, output.file.unit));
  const sheet = new Sheet(kit, react.of.name, { react: react.of.at, output: of.at }, doubts);
  for (const [landed, says] of [[onRoot?.react, pair.react.file.says], [onRoot?.output, pair.output.file.says]] as const) {
    if (landed?.written.length) sheet.outside.add(`${says.charAt(0).toUpperCase()}${says.slice(1)} does not declare ${landed.written.map((n) => `\`${n}\``).join(', ')}, which reach its root element all the same: a parent writes them there as that framework does it.`);
  }
  const items = new Items(kit, comparer.runner, declared, project, (s) => void bench.sheet.outside.add(s));
  const bench: Bench = { kit, comparer, link: comparer.link(a, b), declared, items, project, sheet, rows, places: new Set(), claims: [], notices: [], hands: [], owner: pair.react.of, restChildren: content?.carried ?? false };
  takeForGranted(bench, react.of, of, types);

  // each part is looked at whatever came of the others; a fault of the checker itself is said like any other open part
  const part = (what: string, look: () => void): void => {
    try {
      look();
    } catch (e) {
      const reason = e instanceof Unfollowed ? `${whyOpen(e)}.` : `the checker itself failed on this part (${e instanceof Error ? e.message : String(e)}).`;
      bench.sheet = sheet;
      sheet.check({ id: `checker/${what}`, about: 'module', what: `${what} can be compared` }, () => open(reason));
    }
  };
  const { unsettled } = content ?? {};
  if (unsettled) {
    const { react: here, output: there } = says(bench);
    sheet.check({ id: 'props/children', about: 'props', what: 'what a parent writes inside the component shows on both sides', react: unsettled }, () =>
      open(`${here} spreads the other props on an element, which shows what a parent writes inside <${react.of.name}>; ${there} has no place for that, and the types here do not say whether a parent may write anything.`));
  }
  part('the file', () => new ModuleCheck(bench).check());
  part('the order of what is declared', () => checkOrder(bench, pair.react, pair.output));
  part('what is declared', () => new DeclarationCheck(bench, names).check());
  part('the effects', () => new EffectCheck(bench).check());
  if (isComponent(react.of) && isComponent(of)) {
    const [va, vb] = [react.of.view, of.view];
    const view = new ViewCheck(bench);
    part('the view', () => view.check(va, items.start(a), vb, items.start(b), Facts.none));
    part('which elements stay', () => checkKept(bench, va, vb, view.met, (n) => view.path(n)));
  }
  if (!isComponent(react.of) && !isComponent(of)) {
    const [ra, rb] = [react.of.returns, of.returns];
    part('the result', () => result(bench, ra, rb));
  }
  // the last part looks at functions by themselves, where nobody says what their arguments are
  part('which objects are the same', () => checkStandIns(bench));
  part('the values and functions', () => ownValues(bench, names));
  if (kit.atTheirWord.size) sheet.outside.add(`Parents give ${listed([...kit.atTheirWord].map((n) => quote(n)))} what the React file's types say, or nothing.`);
  if (comparer.assumed.size) sheet.outside.add(`Parents give ${listed([...comparer.assumed].map((n) => quote(n)))}, which the React file requires.`);
  for (const name of comparer.byItself) sheet.outside.add(`The functions in ${quote(name)}, which a hook gave, do the same called by themselves and called as its members: they do not use \`this\`.`);
  for (const name of kit.taken.leavesAlone) sheet.outside.add(`${quote(name)} does not change a list or object it is given.`);
  for (const name of kit.taken.ownMethods) sheet.outside.add(`${quote(name)} is a function of what a hook or context gave, not the method that changes a list, set or map in place.`);
  if (comparer.needed.size) sheet.outside.add(`React fails to render where ${listed([...comparer.needed].map(quote))} ${comparer.needed.size > 1 ? 'are' : 'is'} missing, so what the output shows then was not compared.`);
  return { bench, sheet, claims: bench.claims, together: comparer.together };
}

/** The names a component takes out of what the project's hooks give, with where in the result each comes from. */
function fromHooks(scope: Scope, project: Project): Map<string, string> {
  const out = new Map<string, string>();
  for (const s of scope.steps) {
    if (s.kind !== 'hook' || !t.isIdentifier(s.call.callee)) continue;
    const { name } = project.hookCalled(s.call.callee.name, scope.file);
    for (const [local, part] of partsTaken(s, scope)) out.set(local, `${name}${part}`);
  }
  return out;
}

const listed = (all: string[]): string => (all.length < 2 ? (all[0] ?? '') : `${all.slice(0, -1).join(', ')} and ${all.at(-1)!}`);

/** The arguments of a hook stand for each other by their place, whatever they are called. */
function matchParams(react: Parameters<typeof hookParams>[0], output: Parameters<typeof hookParams>[0], names: Names): void {
  const [ps, qs] = [hookParams(react), hookParams(output)];
  for (const [place, q] of qs) {
    const p = ps.get(place);
    names.common.set(q.name, p ? p.name : `${q.name} (only here)`);
    if (p && p.name !== q.name) names.by.set(p.name, 'same-role');
  }
}

/** Whether state is a set for good: TypeScript lets nothing else in, by its type or by the one of its first value. */
function holdsSet({ type, init }: Extract<FormStep, { kind: 'cell' }>): boolean {
  if (type) return t.isTSTypeReference(type) && t.isIdentifier(type.typeName) && ['Set', 'ReadonlySet'].includes(type.typeName.name);
  return !!init && t.isNewExpression(bare(init)) && t.isIdentifier((bare(init) as t.NewExpression).callee, { name: 'Set' });
}

/** Whether React has something to show where a parent gives no `children`, and the output asks for them plainly (`{#if children}`). */
function standsForNone(react: FormNode, output: FormNode, { name, markup, type }: FormProp): boolean {
  const some = (n: FormNode, is: (n: FormNode) => boolean): boolean => is(n) || inside(n).some((c) => some(c, is));
  return markup && !type && some(react, (n) => n.kind === 'slot' && n.name === name && n.fallback.length > 0) && some(output, (n) => n.kind === 'when' && n.branches.some((b) => b.test !== null && t.isIdentifier(bare(b.test), { name })));
}

/** What the comparison rests on that no file shows. Each is said in the report when it was needed. */
function takeForGranted(b: Bench, react: Owner, output: Owner, types: Types): void {
  const { kit, comparer, sheet, link } = b;
  kit.assume = (x) => void (kit.there.has(x) || x.t !== 'sym' ? comparer.needed.add(x) : comparer.assumed.add(x.name));
  kit.assumeWhen = (guard, x) => void sheet.outside.add(`React fails to render where ${quote(x)} is missing and ${quote(guard)} holds, so what the output shows then was not compared.`);
  neededToRender(comparer.runner, b.items.start(link.a.scope));
  if (isComponent(react)) for (const p of react.props) if (!p.optional && !p.fallback) kit.given.set(p.name, types.kinds(p.type));
  if (isComponent(react)) {
    for (const p of react.props) {
      const kinds = p.optional && !p.fallback && !p.markup ? types.kinds(p.type) : null;
      if (kinds !== null && !(kinds & ~(KIND.function | KIND.object | NIL))) kit.orNothing.set(p.name, kinds | KIND.undefined);
    }
  }
  if (isComponent(react) && isComponent(output)) {
    for (const p of output.props) {
      if (!(p.asked || standsForNone(react.view, output.view, p)) || !react.props.some((q) => q.name === p.name && q.markup)) continue;
      kit.orNothing.set(p.name, KIND.object | KIND.undefined);
      sheet.outside.add(`A parent of ${says(b).output} says whether it gives \`${p.name}\`: something to show, or nothing. React's \`${p.name} != null\` is also true of \`false\` and of an empty text.`);
    }
  }
  if (isComponent(react) && isComponent(output) && output.fallthrough && !react.rest) {
    const { react: here, output: there } = says(b);
    sheet.outside.add(`Parents give only the props ${here} declares: ${there} would put any other one on the root element, and ${here} drops it.`);
  }
  for (const s of react.steps) if (s.kind === 'cell' && holdsSet(s)) kit.sets.add(link.a.scope.common(s.name));
  // a function React uses as a reducer only gives a value, also where the output calls it by hand
  for (const s of react.steps) {
    if (s.kind !== 'reducer' || !t.isIdentifier(s.reduce)) continue;
    const named = link.a.scope.lookup(s.reduce.name);
    if (named.kind === 'module' || named.kind === 'import') kit.pure.add(kit.sym(named.kind, named.name));
  }
}

function result(b: Bench, x: t.Expression | null, y: t.Expression | null): void {
  const { items, kit, link } = b;
  const { react, output } = says(b);
  if (x && y && !isComponent(b.owner)) handsBack(b, b.owner, x, y, items.start(link.a.scope), items.start(link.b.scope));
  b.sheet.check({ id: 'returns', about: 'hooks', what: 'the hook gives back the same', react: x, output: y }, () => {
    const [v, w] = [x ? items.value(x, items.start(link.a.scope)) : kit.undefined, y ? items.value(y, items.start(link.b.scope)) : kit.undefined];
    const to = x && y ? { ...openReceiver(b, 'the code that calls the hook', x, y, b.project.canonicalName(b.owner)), child: b.owner, isHook: true as const } : null;
    const sentence = (): string => `the hook gives back ${quote(v)} in ${react} and ${quote(w)} in ${output}`;
    return to ? sameHanded(b, v, w, Facts.none, to, 'returns', sentence) : sameValue(b, v, w, Facts.none, sentence);
  });
}

/** A value or function a component names for itself. */
interface Own {
  about: 'derived' | 'functions';
  at: At;
}

function ownOf(scope: Scope): Map<string, Own> {
  const out = new Map<string, Own>();
  for (const s of scope.steps) {
    if (s.kind === 'derived') out.set(s.name, { about: 'derived', at: s.at });
    if (s.kind === 'function') out.set(s.name, { about: 'functions', at: s.at });
    if (s.kind === 'taken') for (const n of s.names) out.set(n, { about: 'derived', at: s.at });
  }
  return out;
}

/**
 * The component's own values and functions, looked at last. A pair that is not the same, or a part only one side has,
 * still does no harm when every place that uses it was shown to be the same, since that is where its code was run. For the
 * same reason a difference in one is no proof of a difference in the component while those places are only undecided.
 */
function ownValues(b: Bench, names: Names): void {
  const { sheet, kit, link, items, comparer } = b;
  const { react, output } = says(b);
  const [sa, sb] = [link.a.scope, link.b.scope];
  const [as, bs] = [ownOf(sa), ownOf(sb)];
  const [usedA, usedB] = [usedNames(sa.of), usedNames(sb.of)];
  const { worst: elsewhere } = sheet;
  const value = (s: Scope, n: string): Term => comparer.runner.values.name(n, s.root, items.start(s).st, t.identifier(n));

  for (const [name, x] of as) {
    const other = names.pairs.get(name);
    const y = other === undefined ? undefined : bs.get(other);
    const what = x.about === 'functions' ? `\`${name}\` does the same` : `\`${name}\` is the same`;
    sheet.check({ id: `${x.about}/${name}`, about: x.about, what, react: x.at, output: y?.at }, (): Found => {
      if (!usedA.has(name)) return kit.by('not-used-anywhere'), OK;
      if (other === undefined || !y) return kit.by('compared-where-used'), OK;
      const by = names.by.get(name);
      if (by) kit.by(by);
      const same = attempt((): Found => {
        const [v, w] = [value(sa, name), value(sb, other)];
        if (v.t === 'closure' && w.t === 'closure') return sameCall(b, v.closure, w.closure, hearsLeavesOnly(name, sa.of) && hearsLeavesOnly(other, sb.of), () => `\`${name}\` does not do the same in ${react} and ${output}`);
        return sameValue(b, v, w, Facts.none, () => `\`${name}\` is ${quote(v)} in ${react} and ${quote(w)} in ${output}`);
      });
      if (same.ok) return same;
      if (elsewhere === 'proved') return kit.by('compared-where-used'), OK;
      return elsewhere === 'open' && same.sure ? open(`${same.reason} Whether that shows depends on the places that use it, and not all of those could be decided.`, same.react, same.output) : same;
    });
  }
  for (const [name, y] of bs) {
    if (!names.onlyOutput.has(name)) continue;
    sheet.check({ id: `${y.about}/output ${name}`, about: y.about, what: `\`${name}\` changes nothing that is not compared elsewhere`, output: y.at }, () => (kit.by(usedB.has(name) ? 'compared-where-used' : 'not-used-anywhere'), OK));
  }
}

/** Two functions of the component called at the start of a turn, with the same arguments; `leaf`: with the event of an element that holds no other. */
function sameCall({ comparer, kit, link }: Bench, x: Closure, y: Closure, leaf: boolean, sentence: () => string): Found {
  const args = leaf ? [kit.sym('event', '0')] : Array.from({ length: Math.max(x.node.params.length, y.node.params.length) }, (_, i) => kit.sym('arg', `0.${i}`));
  const run = (f: Closure) => (st: State): Path[] => ((st.leaf = leaf), comparer.runner.call(f, args, st));
  return found(comparer.runs(run(x), run(y), link, 'compared', Facts.none, x.kept.size || y.kept.size ? undefined : [x, y]), sentence, x.node, y.node);
}

/** Code the checker cannot follow, as an open answer. */
function attempt(look: () => Found): Found {
  try {
    return look();
  } catch (e) {
    if (e instanceof Unfollowed) return open(`${whyOpen(e)}.`);
    throw e;
  }
}
