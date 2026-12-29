import ts from 'typescript';
import { messageOf } from '../typecheck/host.js';
import type { NativeFinding } from './finding.js';
import { lineOf, type NativeProgram } from './program.js';
import { SCOPE_CODES, inType, nodeAt } from './scope.js';

/**
 * TypeScript's errors over one file, strict, against the real React Native and Expo packages and without a browser's
 * types. What the scope check already explains is left out, unless it stands in a type: `HTMLDivElement` as a type
 * does not crash, and is still a type that does not exist here.
 */
export function typeFindings(program: NativeProgram, path: string, source: ts.SourceFile, scope: readonly NativeFinding[]): NativeFinding[] {
  const explained = new Set(scope.filter((f) => f.path === path && f.severity === 'error').map((f) => f.line));
  const out: NativeFinding[] = [];
  for (const d of [...program.program.getSyntacticDiagnostics(source), ...program.program.getSemanticDiagnostics(source)]) {
    const node = d.start === undefined ? null : nodeAt(source, d.start);
    const line = node ? lineOf(node) : null;
    if (SCOPE_CODES.has(d.code) && !(node && inType(node) && UNKNOWN_TYPE.has(d.code))) continue;
    // a missing file or export, or a name read too early, is one fault: the scope check's line says it
    if (SAID_BY_SCOPE.has(d.code) && explained.has(line)) continue;
    out.push({ check: 'types', code: 'type-error', severity: 'warning', path, line, message: messageOf(d).split('\n')[0] ?? '' });
  }
  return out;
}

const UNKNOWN_TYPE = new Set([2304, 2552, 2583, 2584]);
const SAID_BY_SCOPE = new Set([2305, 2307, 2454, 2459, 2460, 2614, 2724, 2792]);
