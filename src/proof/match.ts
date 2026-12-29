import * as t from '@babel/types';
import type { FormComponent, FormHook, FormImport, FormStep } from '../form/types.js';
import { bare, codeOf, eachViewCode, isLatestCall, isUse, isWriteCall, walk } from './forms.js';
import { isPackage, knownPackage, lastSegment, samePath } from './libraries.js';
import { radixPart } from './radix-words.js';
import type { RuleName } from './rules.js';
import type { UnitScope } from './scope.js';
import { shapeOf } from './shape.js';

/** What a name is, coarsely: only names of one family can stand for each other. */
type Family = 'state' | 'ref' | 'derived' | 'function' | 'id' | 'context' | 'hook' | 'rest';

export interface Names {
  /** the output's own name to the name both sides are compared under */
  common: Map<string, string>;
  /** React names with the output's name for them */
  pairs: Map<string, string>;
  /** the rule that paired a name, for pairs that do not share one */
  by: Map<string, RuleName>;
  onlyReact: Set<string>;
  onlyOutput: Set<string>;
}

type Owner = FormComponent | FormHook;

function familyNames(of: Owner): Map<string, { family: Family; step: FormStep | null }> {
  const out = new Map<string, { family: Family; step: FormStep | null }>();
  if ('rest' in of && of.rest) out.set(of.rest, { family: 'rest', step: null });
  for (const step of of.steps) {
    switch (step.kind) {
      case 'cell':
      case 'reducer':
        out.set(step.name, { family: 'state', step });
        if (step.kind === 'reducer') out.set(step.dispatch, { family: 'function', step });
        break;
      case 'element':
      case 'box':
        out.set(step.name, { family: 'ref', step });
        break;
      case 'derived':
        out.set(step.name, { family: 'derived', step });
        break;
      case 'taken':
        for (const n of step.names) out.set(n, { family: 'derived', step });
        break;
      case 'function':
      case 'id':
      case 'context':
        out.set(step.name, { family: step.kind, step });
        break;
      case 'hook':
        for (const n of step.names) out.set(n, { family: 'hook', step });
        break;
      default:
        break;
    }
  }
  return out;
}

/**
 * Pairs the names of one component on both sides: by name first, then what is left by what it is used for.
 *
 * A pairing is a guess, and a wrong guess does no harm. Everything else is compared under it, so a name paired with the
 * wrong one shows up as a difference in every place that uses it. Names left alone keep a name of their own, which is
 * equal to nothing on the other side.
 */
export function matchNames(react: Owner, output: Owner): Names {
  const a = familyNames(react);
  const b = familyNames(output);
  const names: Names = { common: new Map(), pairs: new Map(), by: new Map(), onlyReact: new Set(), onlyOutput: new Set() };
  const pair = (x: string, y: string, by?: RuleName): void => {
    names.pairs.set(x, y);
    names.common.set(y, x);
    if (by) names.by.set(x, by);
  };
  for (const [name, { family }] of a) if (b.get(name)?.family === family) pair(name, name);

  // a component has one object for what nobody named, whatever it calls it
  const rests = [a, b].map((all) => [...all].filter(([, { family }]) => family === 'rest').map(([name]) => name));
  if (rests[0]![0] !== undefined && rests[1]![0] !== undefined && !names.pairs.has(rests[0]![0]) && !names.common.has(rests[1]![0])) pair(rests[0]![0], rests[1]![0], 'same-role');

  const left = (all: typeof a, taken: (n: string) => boolean): string[] => [...all.keys()].filter((n) => !taken(n));
  const leftA = left(a, (n) => names.pairs.has(n));
  const leftB = left(b, (n) => names.common.has(n));
  if (leftA.length && leftB.length) {
    const usesA = usesOf(react, names.pairs, null);
    const usesB = usesOf(output, null, names.common);
    const scored = leftA.flatMap((x) =>
      leftB
        .filter((y) => a.get(x)!.family === b.get(y)!.family)
        .map((y) => ({ x, y, score: overlap(usesA.get(x), usesB.get(y)) })),
    );
    for (const { x, y, score } of scored.sort((p, q) => q.score - p.score)) {
      if (score <= 0 || names.pairs.has(x) || names.common.has(y)) continue;
      // as good a match elsewhere means the uses do not tell which one it is
      if (scored.some((o) => o.score === score && (o.x === x) !== (o.y === y) && !names.pairs.has(o.x) && !names.common.has(o.y))) continue;
      pair(x, y, 'same-role');
    }
  }
  for (const x of a.keys()) if (!names.pairs.has(x)) names.onlyReact.add(x);
  for (const y of b.keys()) {
    if (names.common.has(y)) continue;
    names.onlyOutput.add(y);
    names.common.set(y, `${y} (only here)`);
  }
  return names;
}

function overlap(a: Map<string, number> | undefined, b: Map<string, number> | undefined): number {
  if (!a || !b) return 0;
  let shared = 0;
  let all = 0;
  for (const k of new Set([...a.keys(), ...b.keys()])) {
    const [x, y] = [a.get(k) ?? 0, b.get(k) ?? 0];
    shared += Math.min(x, y);
    all += Math.max(x, y);
  }
  return all ? shared / all : 0;
}

/** Where each name is used, as marks that do not depend on the name itself. */
function usesOf(of: Owner, pairs: ReadonlyMap<string, string> | null, common: ReadonlyMap<string, string> | null): Map<string, Map<string, number>> {
  const own = familyNames(of);
  const uses = new Map<string, Map<string, number>>();
  const settledName = (n: string): string => (pairs ? (pairs.has(n) || !own.has(n) ? n : '?') : (common!.get(n) ?? (own.has(n) ? '?' : n)));
  const mark = (name: string, what: string): void => {
    const m = uses.get(name) ?? new Map<string, number>();
    m.set(what, (m.get(what) ?? 0) + 1);
    uses.set(name, m);
  };
  const look = (code: t.Node, place: string): void =>
    walk(code, (n, parent) => {
      if (isWriteCall(n) || isLatestCall(n)) {
        const cell = n.arguments[0];
        if (t.isIdentifier(cell) && own.has(cell.name)) mark(cell.name, `${isWriteCall(n) ? 'written' : 'newest'} in ${place}`);
        for (const rest of n.arguments.slice(1)) look(rest, place);
        return false;
      }
      if (t.isIdentifier(n) && own.has(n.name) && isUse(n, parent)) {
        mark(n.name, `read in ${place}`);
        // what surrounds it says more than where it is
        if (parent) mark(n.name, `within ${shapeOf(bare(parent), (x) => (x === n.name ? '#' : settledName(x)))}`);
      }
      return true;
    });
  for (const [name, { step }] of own) {
    if (!step) continue;
    if (step.kind === 'cell' || step.kind === 'box') mark(name, `starts as ${step.init ? shapeOf(step.init, settledName) : 'nothing'}`);
    if (step.kind === 'derived' || step.kind === 'taken') mark(name, `is ${shapeOf(step.value, settledName)}`);
    if (step.kind === 'function') mark(name, `does ${shapeOf(step.node, settledName)}`);
    if (step.kind === 'context') mark(name, `reads ${step.context}`);
    if (step.kind === 'hook') mark(name, `from ${shapeOf(step.call.callee)}`);
    if (step.kind === 'id' || step.kind === 'element') mark(name, step.kind);
  }
  for (const step of of.steps) for (const code of codeOf(step)) look(code, 'name' in step ? `${step.kind} ${settledName(step.name)}` : step.kind);
  if ('view' in of) eachViewCode([of.view], (code, use) => look(code, `${use.kind} ${use.name} of ${use.node.kind === 'element' ? use.node.tag : use.node.kind === 'component' ? use.node.name : use.node.kind}`));
  if ('returns' in of && of.returns) look(of.returns, 'returns');
  return uses;
}

/** How an import of the output was recognised. */
export interface ImportMatch { react: FormImport; output: FormImport; by: RuleName | null; trusted: string | null }

/**
 * Gives imports and module names of the output the names of their React counterparts, so a use of `cn` is a use of the
 * same function on both sides. What finds no counterpart keeps its own name.
 */
export function matchFiles(react: UnitScope, output: UnitScope): ImportMatch[] {
  const found: ImportMatch[] = [];
  const reactImports = react.unit.imports.filter((i) => !i.typeOnly && i.imported !== '');
  for (const o of output.unit.imports) {
    if (o.typeOnly || o.imported === '') continue;
    const all = reactImports.map((r) => ({ r, by: sameImport(r, o) })).filter((x) => x.by !== undefined);
    const best = all.find((x) => x.r.local === o.local) ?? (all.length === 1 ? all[0] : undefined);
    if (!best) continue;
    output.imports.set(o.local, `${best.r.from}#${best.r.imported}`);
    found.push({ react: best.r, output: o, by: best.by ?? null, trusted: best.by === 'library-counterpart' ? `${best.r.from} and ${o.from}` : null });
  }
  // a module name React has too stands for that one; any other is kept apart from every name of React
  for (const [name, entry] of output.module) output.module.set(name, { ...entry, name: react.module.get(name)?.name ?? `${name} (only here)` });
  return found;
}

/** The rule by which two imports are the same thing, null when they are as written, undefined when they are not. */
function sameImport(r: FormImport, o: FormImport): RuleName | null | undefined {
  if (r.from === o.from && r.imported === o.imported) return null;
  const [kr, ko] = [knownPackage(r.from, r.imported), knownPackage(o.from, o.imported)];
  if (kr && ko) return kr.family === ko.family && kr.name === ko.name ? 'library-counterpart' : undefined;
  if (isPackage(r.from) || isPackage(o.from)) return undefined;
  // a component file has one default export, the component named like the file
  const single = /\.(vue|svelte)$/.test(o.from) && o.imported === 'default';
  // a file with several components becomes several files: `{ CardTitle } from './card'` is './CardTitle.vue'
  if (single && !samePath(r.from, o.from)) return r.imported.toLowerCase() === lastSegment(o.from) && samePath(folder(r.from), folder(o.from)) ? 'same-file' : undefined;
  if (!samePath(r.from, o.from)) return undefined;
  if (r.imported === o.imported) return 'same-file';
  const name = (r.imported === 'default' ? r.local : r.imported).toLowerCase();
  return single && (name === lastSegment(o.from) || name === lastSegment(r.from)) ? 'same-file' : undefined;
}

const folder = (path: string): string => path.replace(/[^/]*$/, '');

/** What a component is called on both sides: where it comes from and its name, or its own name in this file. */
export function componentName(name: string, file: UnitScope): string {
  const [first = '', ...rest] = name.split('.');
  const i = file.unit.imports.find((x) => x.local === first && !x.typeOnly);
  if (!i) return name;
  const part = radixPart(name, file.unit.imports);
  if (part) return `radix#${part.pkg}.${part.part}`;
  const known = knownPackage(i.from, i.imported);
  if (known) return `${known.family}#${known.name}${rest.join('')}`;
  return `${file.imports.get(first) ?? first}${rest.length ? `.${rest.join('.')}` : ''}`;
}
