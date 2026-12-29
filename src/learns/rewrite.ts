import * as t from '@babel/types';
import { parseSource } from '../analyzer/parse.js';
import { bareOf, declaredBy, freeNames, walk } from './names.js';
import { FileFacts, matchesOf, type Found, type Match } from './match.js';
import { REACT_NAMES, sidesOf, type Pattern, type Sides, type Spot } from './pattern.js';
import type { Rule } from './rule.js';

export interface Rewritten {
  code: string;
  /** each use of a rule, with the lines it stands on in the file as it was written */
  used: { rule: string; line: number; lastLine: number }[];
  /** for each line of `code`, the line of the file it came from */
  lines: number[];
}

/** How often the rules may go over one file, and how often they may be used in it: a rule may not feed itself for ever. */
const ROUNDS = 4;
const MOST_USES = 50;

interface Edit {
  start: number;
  end: number;
  text: string;
}

/** Puts texts in the places of another; the places do not overlap. */
export function splice(text: string, edits: readonly Edit[]): string {
  let out = '';
  let at = 0;
  for (const e of [...edits].sort((a, b) => a.start - b.start || a.end - b.end)) {
    out += text.slice(at, e.start) + e.text;
    at = e.end;
  }
  return out + text.slice(at);
}

/** Uses rules on a file wherever they apply. Null when none does. */
export function applyRules(code: string, file: string, rules: readonly Sides[], whyNot?: (reason: string) => void): Rewritten | null {
  let now = code;
  let lines = Array.from({ length: code.split('\n').length }, (_, i) => i + 1);
  const used: Rewritten['used'] = [];
  for (let round = 0; round < ROUNDS; round++) {
    let changed = false;
    for (const sides of rules) {
      const facts = new FileFacts(parseSource(now, file));
      const wanted = new Set<string>();
      const edits: Edit[] = [];
      for (const match of matchesOf(sides, facts, whyNot)) {
        if (used.length + edits.length >= MOST_USES) break;
        const text = replacement(sides, match, now, facts, wanted);
        if (text !== null) edits.push({ start: match.start, end: match.end, text });
        else whyNot?.('a name of it would mean something else where "to" puts it.');
      }
      if (!edits.length) continue;
      const imports = importOf(facts, wanted);
      const next = splice(now, imports ? [imports, ...edits] : edits);
      try {
        parseSource(next, file);
      } catch {
        // what stands there cannot be put together this way, so the rule does not apply here
        whyNot?.('what comes out is no code that can be read.');
        continue;
      }
      used.push(...edits.map((e) => ({ rule: sides.rule.name, line: lines[lineAt(now, e.start) - 1] ?? 1, lastLine: lines[lineAt(now, e.end) - 1] ?? 1 })));
      lines = linesAfter(now, lines, edits);
      now = next;
      changed = true;
    }
    if (!changed) break;
  }
  return used.length ? { code: now, used, lines } : null;
}

export const compiledRules = (rules: readonly Rule[]): Sides[] => rules.map(sidesOf);

const lineAt = (text: string, at: number): number => text.slice(0, at).split('\n').length;

/** The import React's exports need that the replacement names; on the line of the first statement, so no line moves. */
function importOf(facts: FileFacts, wanted: ReadonlySet<string>): Edit | null {
  if (!wanted.size) return null;
  const at = facts.file.program.body[0]?.start ?? 0;
  return { start: at, end: at, text: `import { ${[...wanted].join(', ')} } from 'react'; ` };
}

/** The lines the new text came from: what is put in counts from where the old text began. */
function linesAfter(text: string, lines: readonly number[], edits: readonly Edit[]): number[] {
  const out: number[] = [];
  let line = 1;
  const upTo = (last: number): void => {
    for (; line <= last; line++) out.push(lines[line - 1] ?? line);
  };
  for (const e of [...edits].sort((a, b) => a.start - b.start)) {
    const [first, last] = [lineAt(text, e.start), lineAt(text, e.end)];
    upTo(first);
    for (let i = 1; i < e.text.split('\n').length; i++) out.push(lines[Math.min(first + i, last) - 1] ?? first);
    line = Math.max(line, last + 1);
  }
  upTo(lines.length);
  return out;
}

/** The replacement's text for one match; null when what stands there cannot be put into it. */
function replacement({ rule, to }: Sides, match: Match, code: string, facts: FileFacts, wanted: Set<string>): string | null {
  const cut = (n: t.Node): string => code.slice(n.start ?? 0, n.end ?? 0);
  const names = new Map<string, string>();
  const nameOf = (hole: string): string => {
    const known = match.found.get(hole)?.name ?? names.get(hole);
    if (known !== undefined) return known;
    const made = facts.fresh(hole.slice(1));
    names.set(hole, made);
    return made;
  };
  const edits: Edit[] = [];
  for (const [name, places] of to.own) {
    const now = facts.names.has(name) ? facts.fresh(name) : (facts.names.add(name), name);
    if (now !== name) for (const p of places) edits.push({ start: p.start, end: p.end, text: p.short ? `${name}: ${now}` : now });
  }
  const missing: string[] = [];
  for (const [name, places] of to.outside) {
    if (!REACT_NAMES.has(name)) continue;
    let now = facts.nameOf(name);
    if (now === null) {
      const local = facts.names.has(name) ? facts.fresh(name) : name;
      now = local;
      facts.react.set(local, name);
      missing.push(local === name ? name : `${name} as ${local}`);
    }
    if (now !== name) for (const p of places) edits.push({ start: p.start, end: p.end, text: p.short ? `${name}: ${now}` : now });
  }
  let fits = true;
  const filled = fill(to, edits, (spot, range) => {
    const about = rule.holes[spot.hole]!;
    const found: Found = match.found.get(spot.hole) ?? { nodes: [] };
    if (about.is === 'name') {
      const [pattern] = found.nodes;
      return [spot.form === 'declared' && pattern && found.name === undefined ? cut(pattern) : nameOf(spot.hole)];
    }
    if (!spot.given) return found.nodes.map((n) => written(n, spot, cut));
    const [node] = found.nodes;
    const text = node ? withNames(node, cut(node), new Map(about.uses!.map((u, i) => [nameOf(u), range(spot.given![i]!)]))) : null;
    if (text === null) fits = false;
    return [text === null ? '' : `(${text})`];
  });
  if (!fits) return null;
  for (const m of missing) wanted.add(m);
  if (rule.on === 'statements') return filled;
  const [root] = to.roots;
  // between tags an element stands as it is, and anything else in braces
  if (match.child) return t.isJSXElement(root) || t.isJSXFragment(root) ? filled : `{${filled}}`;
  return isWhole(root!) ? filled : `(${filled})`;
}

/**
 * A pattern with its holes filled. `textsOf` gives what stands in a spot: one text, or as many as a run has; it can ask for
 * a range of the pattern, filled the same way. A run of none takes the comma beside it along.
 */
export function fill(pattern: Pattern, edits: readonly Edit[], textsOf: (spot: Spot, range: (r: { start: number; end: number }) => string) => readonly string[]): string {
  const { text, spots } = pattern;
  const range = ({ start, end }: { start: number; end: number }): string => {
    const own = spots.filter((s) => s.start >= start && s.end <= end);
    const outer = own.filter((s) => !own.some((o) => o !== s && o.start <= s.start && s.end <= o.end));
    const places = outer.map((s): Edit => {
      const texts = textsOf(s, range);
      if (s.form !== 'list') return { start: s.start, end: s.end, text: texts.join(s.form === 'statements' ? '\n' : s.form === 'attributes' ? ' ' : '') };
      if (texts.length) return { start: s.start, end: s.end, text: texts.join(', ') };
      const [after] = /^\s*,/.exec(text.slice(s.end, end)) ?? [];
      if (after) return { start: s.start, end: s.end + after.length, text: '' };
      const [before] = /,\s*$/.exec(text.slice(start, s.start)) ?? [];
      return { start: s.start - (before?.length ?? 0), end: s.end, text: '' };
    });
    const rest = edits.filter((e) => e.start >= start && e.end <= end && !places.some((p) => p.start <= e.start && e.end <= p.end));
    return splice(text.slice(start, end), [...places, ...rest].map((e) => ({ ...e, start: e.start - start, end: e.end - start })));
  };
  return range({ start: 0, end: text.length });
}

/** One piece of the file's code, as it is written where the replacement has it. */
function written(node: t.Node, spot: Spot, cut: (n: t.Node) => string): string {
  if (spot.form === 'statements') {
    const text = cut(node);
    return /[;}]\s*$/.test(text) ? text : `${text};`;
  }
  if (spot.form === 'attributes') return cut(node);
  if (spot.form === 'children') {
    if (t.isJSXElement(node) || t.isJSXFragment(node) || t.isJSXText(node) || t.isJSXExpressionContainer(node)) return cut(node);
    return `{${cut(node)}}`;
  }
  if (t.isJSXText(node)) return JSON.stringify(node.value.split(/\r?\n/).map((l, i, all) => (i ? l.trimStart() : l).replace(i < all.length - 1 ? /\s+$/ : /$^/, '')).filter(Boolean).join(' '));
  const it = t.isJSXExpressionContainer(node) ? node.expression : node;
  if (spot.form === 'list') return t.isSequenceExpression(bareOf(it)) ? `(${cut(it)})` : cut(it);
  return isWhole(it) ? cut(it) : `(${cut(it)})`;
}

/** Stays one thing whatever stands beside it. */
function isWhole(n: t.Node): boolean {
  return t.isIdentifier(n) || t.isLiteral(n) || t.isMemberExpression(n) || t.isCallExpression(n) || t.isArrayExpression(n) || t.isJSXElement(n) || t.isJSXFragment(n) || t.isTSNonNullExpression(n);
}

/**
 * A piece of code with some of its names replaced by others' code; null when a function inside it declares a name that
 * code reads, which would then mean something else.
 */
function withNames(node: t.Node, text: string, by: ReadonlyMap<string, string>): string | null {
  const reads = new Set([...by.values()].flatMap((code) => [...freeNames(parseSource(`(${code});`, 'given.tsx').program).keys()]));
  let taken = false;
  walk(node, (n) => void (taken ||= !t.isIdentifier(n) && declaredBy(n).some((d) => reads.has(d.name))));
  if (taken) return null;
  const from = node.start ?? 0;
  const edits: Edit[] = [];
  const free = freeNames(node);
  const short = new Set<number>();
  walk(node, (n) => void (t.isObjectProperty(n) && n.shorthand && short.add(n.key.start ?? 0)));
  for (const [name, code] of by) {
    for (const place of free.get(name) ?? []) {
      const start = place.start ?? 0;
      // a name in a tag can only become another name
      if (t.isJSXIdentifier(place) && !/^[\w$]+$/.test(code)) return null;
      const put = /^[\w$]+$/.test(code) ? code : `(${code})`;
      edits.push({ start: start - from, end: (place.end ?? 0) - from, text: short.has(start) ? `${name}: ${put}` : put });
    }
  }
  return splice(text, edits);
}
