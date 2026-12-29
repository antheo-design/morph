import type * as t from '@babel/types';
import type { Link, Wrong } from './compare.js';
import type { Facts } from './facts.js';
import type { Kit } from './kit.js';
import { code, does, laterParts, quote, when } from './say.js';
import type { Outcome, Path } from './state.js';
import { partsOf, type Sym, type Term } from './term.js';
import type { Example } from './witness.js';

/** Why two pieces of code are not shown to be the same. */
export interface Difference {
  /** an example shows that they differ; without one the checker only could not show that they are the same */
  sure: boolean;
  /** one plain sentence */
  reason: string;
  /** the values that show it, for a caller that writes the sentence itself */
  example?: Example | null;
  a: t.Node | null;
  b: t.Node | null;
  /** the code is more than the runner follows, so comparing its shape may still settle it */
  unfollowed?: true;
}

interface Case {
  wrong: Wrong;
  a: Path;
  b: Path;
  facts: Facts;
  link: Link;
  example: Example | null;
  sure: boolean;
  kit: Kit;
}

/** Puts the first thing two ways do differently into one sentence for whoever has to fix it. */
export function explain(c: Case): Difference {
  const { wrong, a, b } = c;
  const says = c.link.b.scope.file.says;
  const react = c.link.a.scope.file.says;
  const [x, y] = [wrong.a, wrong.b];
  const [va, vb] = valuesOf(c);
  const places = { a: x?.at ?? endOf(a), b: y?.at ?? endOf(b) };

  const newer = newerRead(c, va, vb);
  if (newer) return { sure: c.sure, reason: `${newer.reason}.`, a: places.a, b: newer.at ?? places.b };

  const failed = thrown(c);
  const said = when(c.facts);
  const on = failed && said ? `${said} and ${failed}` : said || (failed && ` when ${failed}`);
  let reason: string;
  switch (wrong.kind) {
    case 'missing':
      reason = `${react} ${does(x!)}${on}; ${says} does not`;
      break;
    case 'extra':
      reason = `${says} ${does(y!)}${on}; ${react} does not`;
      break;
    case 'other':
    case 'value':
    case 'arguments':
      reason = x && y && does(x) !== does(y) ? `${react} ${does(x)} where ${says} ${does(y)}${on}` : x && y && x.kind === 'call' ? `both sides call ${quote(x.fn)}${on}, but what they hand over does not do the same` : `${react} ${x ? does(x) : 'goes on'} and ${says} does it differently${on}`;
      break;
    case 'seen':
      reason = `while ${x ? does(x).replace(/^calls /, '') : 'the call'} runs, a function this component gave away can read ${quote(wrong.cell!)}: ${react} still shows it the old value, ${says} the new one`;
      break;
    case 'end':
      reason = `${ended(react, a)}${on}, ${ended(says, b)}`;
      break;
    case 'returns':
      reason = `${react} gives back ${va ? quote(va) : 'nothing'}, ${says} gives back ${vb ? quote(vb) : 'nothing'}${on}`;
      break;
    case 'cleanup':
      reason = `the cleanup does not do the same on both sides`;
      break;
    case 'left': {
      const cell = wrong.cell!;
      const kept = (v: Term | undefined): boolean => v?.t === 'sym' && v.name === cell && v.moment === '';
      const local = /^\d|^slot /.test(cell);
      const name = local ? 'a value its functions share' : quote(cell);
      if (kept(va)) reason = `${says} sets ${name} to ${quote(vb!)}${on}; ${react} leaves it as it is`;
      else if (kept(vb)) reason = `${react} sets ${name} to ${quote(va!)}${on}; ${says} leaves it as it is`;
      else reason = `${react} sets ${name} to ${va ? quote(va) : 'something'}, ${says} to ${vb ? quote(vb) : 'something else'}${on}`;
      const at = (p: Path): t.Node | null => p.state.wrote.get(cell) ?? endOf(p);
      return { sure: c.sure, reason: `${reason}${exampleOf(c.example, c.sure)}.`, a: at(a), b: at(b) };
    }
  }
  return { sure: c.sure, reason: `${reason}${exampleOf(c.example, c.sure)}.`, ...places };
}

/** What failed on the way to the difference, when something did. */
function thrown({ a, b, facts }: Case): string {
  const failed = facts.literals.findLast((l) => l.truth && l.term.t === 'sym' && l.term.role === 'fails');
  if (!failed) return '';
  const cause = [a, b].map((p) => p.state.trace[Number((failed.term as Sym).name.split('.').at(-1))]).find((o) => o?.kind === 'call');
  return cause?.kind === 'call' ? `${quote(cause.fn)} throws` : '';
}

const endOf = (p: Path): t.Node | null => (p.end.how === 'return' || p.end.how === 'throw' ? p.end.at : null);

function ended(who: string, p: Path): string {
  if (p.end.how !== 'throw') return `${who} goes on`;
  return p.end.value.t === 'sym' && p.end.value.name === 'missing' ? `${who} fails because something it reads from is missing` : `${who} throws ${quote(p.end.value)}`;
}

/** The two values a difference is about. */
function valuesOf(c: Case): [Term | undefined, Term | undefined] {
  const { wrong } = c;
  if (wrong.values) return wrong.values;
  const value = (o: Outcome | null): Term | undefined => {
    if (!o) return undefined;
    if (o.kind === 'call') return wrong.part !== undefined ? o.args[wrong.part] : undefined;
    if (o.kind === 'set') return o.value ?? undefined;
    return o.kind === 'await' || o.kind === 'make' ? o.value : undefined;
  };
  if (wrong.kind === 'returns') return [c.a.end.how === 'return' ? c.a.end.value : undefined, c.b.end.how === 'return' ? c.b.end.value : undefined];
  return [value(wrong.a), value(wrong.b)];
}

/**
 * The most common cause by far: the converted file reads state after something could have changed it, where React keeps
 * the value of its render. Only said when the run itself recorded such a read and the values differ in just that.
 */
function newerRead(c: Case, va: Term | undefined, vb: Term | undefined): { reason: string; at: t.Node | null } | null {
  // of two frameworks where code sees the values of now, none keeps an older one
  if (c.link.a.scope.file.unit.reads !== 'snapshot') return null;
  const says = c.link.b.scope.file.says;
  const react = c.link.a.scope.file.says;
  // values that differ, or the questions the two ways asked
  const asked = [...c.b.state.facts.literals].map((l) => l.term);
  const own = [...c.a.state.facts.literals].map((l) => l.term);
  const late = (vb ? laterParts(vb) : []).concat(asked.flatMap((x) => laterParts(x)));
  const plain = new Set([...(va ? cellsAtStart(va) : []), ...own.flatMap((x) => cellsAtStart(x))]);
  for (const r of c.b.state.rereads) {
    if (!plain.has(r.cell)) continue;
    const now = late.find((s) => s.name === r.cell);
    if (!now) return { reason: `${says} reads \`${r.cell}\` after changing it; ${react} would still see the old value`, at: r.at };
    return { reason: late2(now, says, react, c), at: r.at };
  }
  const moved = late.find((s) => plain.has(s.name));
  return moved ? { reason: late2(moved, says, react, c), at: null } : null;
}

function late2(s: Sym, says: string, react: string, c: Case): string {
  const name = `\`${s.name}\``;
  if (s.moment.startsWith('later')) return `${says} reads ${name} when the function runs, after it may have changed; ${react} keeps the value from the render that made the function`;
  if (s.moment.startsWith('loop')) return `${says} reads ${name} again in each round of the loop, which changes it; ${react} keeps the value of its render`;
  const index = Number(s.moment.split('.').at(-1));
  const cause = c.b.state.trace[index];
  if (cause?.kind === 'await') return `${says} reads ${name} after waiting, when it may have changed; ${react} keeps the value from before the wait`;
  if (cause?.kind === 'call') return `${says} reads ${name} after ${does(cause).replace(/^calls /, 'calling ').replace(/^builds /, 'building ')}, which may change it; ${react} keeps the value of its render`;
  return `${says} reads ${name} after it may have changed; ${react} keeps the value of its render`;
}

function cellsAtStart(x: Term, out: string[] = [], seen = new Set<Term>()): string[] {
  if (seen.has(x)) return out;
  seen.add(x);
  if (x.t === 'sym' && x.moment === '' && ['cell', 'prop', 'context', 'hook', 'rest'].includes(x.role)) out.push(x.name);
  for (const p of partsOf(x)) cellsAtStart(p, out, seen);
  return out;
}

/** The values of the example, when they are few and say something. */
export function exampleOf(e: Example | null, sure: boolean): string {
  if (!e || !sure) return '';
  const said = e.given.filter((g) => g.value.length < 24 && !g.value.startsWith('<')).slice(0, 3);
  return said.length ? ` (for example with ${said.map((g) => `${quote(code(g.term))} = ${g.value}`).join(', ')})` : '';
}
