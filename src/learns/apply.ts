import type { Project } from '../analyzer/deps.js';
import type { Diagnostic, TargetResult } from '../types.js';
import { applyRules, compiledRules } from './rewrite.js';
import type { Rule } from './rule.js';

interface Source {
  file: string;
  rel: string;
  code: string;
  css: boolean;
  data?: boolean;
}

/** The files of one conversion after rules were used on them. */
export interface Learned<N extends Source> {
  nodes: N[];
  project: Project;
  /** one note for each use, on the line of the file as its owner wrote it */
  notes: Diagnostic[];
  uses: { file: string; rule: string; line: number; lastLine: number }[];
  /** puts the lines of a result back to those of the files as they were written */
  located(result: TargetResult): TargetResult;
}

/** Uses rules on the files of a conversion; null when none of them has anything a rule is for. */
export function learnedSources<N extends Source>(nodes: readonly N[], project: Project, rules: readonly Rule[]): Learned<N> | null {
  const sides = compiledRules(rules);
  const why = new Map(rules.map((r) => [r.name, r.why]));
  const rewritten = new Map<string, string>();
  const lines = new Map<string, readonly number[]>();
  const notes: Diagnostic[] = [];
  const uses: Learned<N>['uses'] = [];
  const out = nodes.map((node) => {
    if (node.css || node.data) return node;
    const next = applyRules(node.code, node.file, sides);
    if (!next) return node;
    rewritten.set(node.file, next.code);
    lines.set(node.rel, next.lines);
    uses.push(...next.used.map((u) => ({ file: node.rel, ...u })));
    notes.push(...next.used.map((u): Diagnostic => ({ code: 'rule', severity: 'info', message: `The learned rule ${u.rule} was used here: ${why.get(u.rule) ?? ''}`.trim(), file: node.rel, line: u.line })));
    return { ...node, code: next.code };
  });
  if (!rewritten.size) return null;
  const back = (d: Diagnostic): Diagnostic => {
    const of = d.file === undefined || d.line === undefined ? undefined : lines.get(d.file);
    return of ? { ...d, line: of[d.line! - 1] ?? d.line! } : d;
  };
  return { nodes: out, project: { ...project, rewritten }, notes, uses, located: (result) => ({ ...result, diagnostics: result.diagnostics.map(back) }) };
}
