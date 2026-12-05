import assert from 'node:assert/strict';
import type { TargetResult } from '../src/types.js';

const CONTEXT_CODES = new Set(['context', 'context-provider', 'context-provider-scope', 'react-use', 'react-runtime', 'imperative-handle', 'forward-ref']);

export function contents(result: TargetResult | undefined, suffix: string): string {
  const f = result?.files.find((x) => x.path.endsWith(suffix));
  assert.ok(f, `emitted ${suffix}: ${result?.files.map((x) => x.path).join(', ')}`);
  return f.contents;
}

export function noContextFindings(result: TargetResult | undefined): void {
  assert.ok(result);
  const found = result.diagnostics.filter((d) => d.severity !== 'info' && CONTEXT_CODES.has(d.code));
  assert.deepEqual(found, [], `${result.target}: ${found.map((d) => d.message).join(' | ')}`);
}
