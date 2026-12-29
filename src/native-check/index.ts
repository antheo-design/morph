/**
 * The checks React Native output passes before morph calls it clean. A phone gives no second chance the way a browser
 * does: one name that does not exist takes the whole screen down, and text outside Text and most values it cannot read
 * are dropped without a word. So the output is read by TypeScript itself, as one program that knows a
 * phone's globals and no browser's, and four checks ask it:
 *
 *   scope   every name declared once, declared at all, declared before it is read, imported from where it exists;
 *           hooks at the top level of a component
 *   names   nothing a phone does not have: globals, members of refs, event fields, props, packages, style values
 *   text    no text outside Text, no HTML tags
 *   types   strict types against the real packages, when there are any to check against
 *
 * Nothing here runs the code. The render check, which does, is in render/ and is for tests and scripts only.
 */
import ts from 'typescript';
import type { EmittedFile } from '../types.js';
import type { NativeFinding } from './finding.js';
import { nameFindings } from './names.js';
import { hasClassRuntime, nativeProgram, pathOf } from './program.js';
import { nativeTypesRoot, noTypesReason } from './root.js';
import { scopeFindings } from './scope.js';
import { styleFindings } from './style.js';
import { textFindings } from './text.js';
import { typeFindings } from './types.js';

export type { NativeCheckName, NativeFinding } from './finding.js';
export { nativeTypesRoot } from './root.js';

export interface NativeCheckOptions {
  /** the converted project: its packages are used, and its React Native when it has one */
  project?: { root: string } | null;
  /** check types against the real packages (default true); off, the other three checks still run */
  types?: boolean;
}

export interface NativeCheckResult {
  findings: NativeFinding[];
  /** why the types were not checked, as the end of a sentence; null when they were */
  untyped: string | null;
}

/** Runs the checks over the files of one conversion together. Findings are in file order, then line order. */
export function checkNative(files: readonly EmittedFile[], options: NativeCheckOptions = {}): NativeCheckResult {
  const project = options.project ?? null;
  const code = files.filter((f) => f.kind !== 'style' && f.kind !== 'report');
  if (!code.some((f) => /\.tsx?$/.test(f.path))) return { findings: [], untyped: null };
  const typesRoot = options.types === false ? null : nativeTypesRoot(project);
  const program = nativeProgram(code, typesRoot, project?.root ?? null);
  const classRuntime = hasClassRuntime(project?.root ?? null) || hasClassRuntime(typesRoot);
  const found: NativeFinding[] = [];
  const parsed: ts.SourceFile[] = [];
  for (const [path, source] of program.sources) {
    const syntax = program.program.getSyntacticDiagnostics(source)[0];
    if (!syntax) {
      parsed.push(source);
      continue;
    }
    const line = source.getLineAndCharacterOfPosition(syntax.start).line + 1;
    found.push({ check: 'scope', code: 'rn-syntax', severity: 'error', path, line, message: `The file does not parse: ${ts.flattenDiagnosticMessageText(syntax.messageText, ' ')}` });
  }
  for (const source of parsed) {
    const path = pathOf(program, source);
    const explained = new Set<ts.Node>();
    const names = nameFindings(program, path, source, classRuntime, explained);
    const scope = scopeFindings(program, path, source, explained);
    found.push(...scope, ...names, ...(typesRoot ? typeFindings(program, path, source, scope) : []));
  }
  // a style and a text are followed from one file into another, and are told where they are written
  found.push(...styleFindings(program, parsed), ...textFindings(program, parsed));
  const order = new Map(code.map((f, i) => [f.path, i]));
  const findings = found.sort((a, b) => (order.get(a.path) ?? 0) - (order.get(b.path) ?? 0) || (a.line ?? 0) - (b.line ?? 0));
  return { findings, untyped: typesRoot ? null : options.types === false ? 'the type check is turned off.' : noTypesReason() };
}
