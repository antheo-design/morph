import { join, relative, resolve } from 'node:path';
import type { RepairResult } from '../ai/repair.js';
import { EXPERIMENTAL, type Diagnostic, type EmittedFile, type Status, type StepComparison, type Target, type UnmountLeaks, type VerifyResult } from '../types.js';
import { bytesOf, toPosix, writeInside } from '../utils/fs-safe.js';
import { describeLeaks } from '../verify/leaks.js';
import { counted } from './words.js';

/** One finding: how serious it is, its code, where it is and what it says. */
export function diagnosticLine({ severity, code, file, line, message }: Diagnostic): string {
  // some findings name their file in the message too, for a place that shows nothing else
  const said = file && message.startsWith(`${file}: `) ? message.slice(file.length + 2) : message;
  return `[${severity}] ${code}${file ? ` ${file}${line ? `:${line}` : ''}` : ''}: ${said}`;
}

/** As many findings of one code as a person reads before the list stops saying anything. */
const SHOWN = 8;

/**
 * Findings for a person to read: each cause once. A library that is not converted is one cause, however many of its
 * parts a file renders; tags of it that stay unconverted and type errors in the unfinished output only follow from it.
 * Nothing is lost: `--json` has every finding, and a line says how many were folded.
 */
export function diagnosticLines(found: readonly Diagnostic[]): string[] {
  const hasError = found.some((d) => d.severity === 'error');
  const parts = new Map<string, number>();
  const roots = new Set<string>();
  const kept: Diagnostic[] = [];
  let typeErrors = 0;
  for (const d of found) {
    // `<MenubarPrimitive.Item> (Radix menubar Item): the Radix package menubar …`
    const root = d.severity === 'error' ? /^<([\w$]+)[\w$.]*> \(Radix /.exec(d.message)?.[1] : undefined;
    if (root) roots.add(root);
    const part = d.code === 'react-library' ? /^<[\w$.]+> \(Radix ([a-z-]+) \w+\): the Radix package /.exec(d.message) : null;
    if (part) {
      const key = `${d.file ?? ''}\0${part[1] ?? ''}`;
      const before = parts.get(key) ?? 0;
      parts.set(key, before + 1);
      if (before) continue;
    } else if (hasError && d.code === 'type-error' && d.severity !== 'error') {
      typeErrors++;
      continue;
    }
    kept.push(d);
  }
  const lines: string[] = [];
  const shown = new Map<string, number>();
  for (const d of kept) {
    const tag = /^<([\w$]+)\.[\w$.]+> is a component held in a variable/.exec(d.message);
    if (tag && roots.has(tag[1] ?? '')) continue;
    if (roots.size && d.code === 'react-library' && /^(?:radix-ui|@radix-ui\/[a-z-]+) is a React-only library/.test(d.message)) continue;
    const kind = `${d.severity} ${d.code}`;
    const nth = (shown.get(kind) ?? 0) + 1;
    shown.set(kind, nth);
    if (nth > SHOWN) continue;
    const pkg = /\(Radix ([a-z-]+) \w+\): the Radix package /.exec(d.message)?.[1];
    const others = pkg ? (parts.get(`${d.file ?? ''}\0${pkg}`) ?? 1) - 1 : 0;
    lines.push(`${diagnosticLine(d)}${others ? ` (${counted(others, 'more part')} of it in this file)` : ''}`);
  }
  for (const [kind, n] of shown) {
    const [severity = '', code = ''] = kind.split(' ');
    if (n > SHOWN) lines.push(`[${severity}] ${code}: ${n - SHOWN} more like these (--json lists them all)`);
  }
  if (typeErrors) lines.push(`${counted(typeErrors, 'type error')} in the unfinished output, which may go with what is not converted (--json lists them)`);
  return lines;
}

export const targetName = (target: string): string => `${target}${EXPERIMENTAL.includes(target as Target) ? ' (experimental)' : ''}`;

interface Made {
  status: Status;
  validated: boolean;
  files: EmittedFile[];
}

/** A file of a refused component can be empty, when nothing in it could be converted: that is no file for anyone. */
const usable = ({ status, files }: Pick<Made, 'status' | 'files'>): EmittedFile[] => (status === 'unsupported' ? files.filter((f) => f.encoding !== undefined || f.contents.trim() !== '') : files);

/** How a target came out, in words: its status, whether its compiler takes it, and how many files it is. */
export function madeWords(made: Made): string {
  const files = usable(made);
  if (!files.length) return `${made.status}, nothing converted`;
  const compiled = made.validated ? 'passes its compiler' : 'FAILS its compiler';
  if (made.status !== 'unsupported') return `${made.status}, ${compiled}, ${counted(files.length, 'file')}`;
  const marked = files.some((f) => f.contents.includes('antheo-morph: not converted'));
  return `unsupported, ${counted(files.length, 'file')}${marked ? ' with what is missing marked in it' : ', not complete'}, ${compiled}`;
}

/** Writes a target's files under its own folder, and gives back where each went, as someone would type it. */
export function writeResult(out: string, target: string, made: Pick<Made, 'status' | 'files'>): string[] {
  return usable(made).map((f) => {
    writeInside(join(resolve(out), target), f.path, bytesOf(f));
    return toPosix(relative(process.cwd(), join(resolve(out), target, f.path)));
  });
}

const LISTED = 12;

/** What was written and where, or how to have it written. */
export function writtenLines(out: string | undefined, written: readonly string[], made: readonly Pick<Made, 'status' | 'files'>[]): string[] {
  if (out === undefined) return made.some((m) => usable(m).length) ? ['Nothing was written. Add --out <folder> to have the files.'] : [];
  if (!written.length) return ['Nothing was written.'];
  return [`written to ${resolve(out)}`, ...written.slice(0, LISTED).map((f) => `  ${f}`), ...(written.length > LISTED ? [`  and ${written.length - LISTED} more`] : [])];
}

/** Assisted mode: one line per attempt, naming the gate that rejected it. */
export function attemptLines(r: RepairResult): string[] {
  const why = (stop: RepairResult['attempts'][number]['failedGate']): string => (stop === 'provider' ? 'the provider call failed' : stop === 'reply' ? 'the reply held no code' : `rejected by the ${stop} gate`);
  return r.attempts.map((a) => `    attempt ${a.iteration}: ${a.accepted ? 'accepted, passed every gate' : why(a.failedGate)}${a.score === null ? '' : ` (lowest match ${(a.score * 100).toFixed(2)}%)`}: ${a.reason}`);
}

/** One line per framework for what an unmount left running (`verify --unmount`). */
export function leakLine(l: UnmountLeaks): string {
  const own = l.framework === 'react' ? l : l.beyondReact;
  if (l.clean) return `  unmount ${l.framework.padEnd(7)} leaves nothing${l.framework === 'react' ? '' : ' that React does not'}`;
  if (!own) return `  unmount ${l.framework.padEnd(7)} not compared (React could not be measured)`;
  return `  unmount ${l.framework.padEnd(7)} leaves running${l.framework === 'react' ? '' : ' (beyond React)'}: ${describeLeaks(own)}`;
}

/** The lines for one scripted step (`verify --steps`): its match, what changed, a failure, and each differing DOM fact. */
export function stepLines(c: StepComparison): string[] {
  const changed = c.changedMatch === null ? (c.changedInReact ? '' : '  (React shows no change)') : `, changed region ${(c.changedMatch * 100).toFixed(2)}%`;
  return [
    `  step ${String(c.index + 1).padStart(2)} ${c.step} ${c.target.padEnd(7)} ${(c.match * 100).toFixed(2)}% match${changed}${c.failure ? `  FAILED: ${c.failure}` : ''}`,
    ...c.state.map((m) => `    ${m.fact}: React ${m.react ?? 'missing'}, ${c.target} ${m.actual ?? 'missing'}`),
  ];
}

/** The text `verify` prints for a result: states, totals, steps, unmount leaks, diagnostics and the report path. */
export function verifyLines(result: VerifyResult): string[] {
  return [
    `${result.file} · ${result.exportName}`,
    ...result.comparisons.map((c) => `  ${c.state.padEnd(6)} ${c.target.padEnd(7)} ${(c.match * 100).toFixed(2)}% match${c.changedFromIdle === false ? '  (no visible change from idle)' : ''}`),
    `  lowest ${(result.minMatch * 100).toFixed(2)}% · ${result.blocked.length} blocked request(s) · ${result.pageErrors.length} page error(s)`,
    ...(result.steps ?? []).flatMap(stepLines),
    ...(result.leaks ?? []).map(leakLine),
    ...result.diagnostics.map((d) => `  ${diagnosticLine(d)}`),
    ...(result.reportPath ? [`  report: ${result.reportPath}`] : []),
  ];
}
