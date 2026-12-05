/**
 * A local hook runs while its Angular component is built, before Angular sets the inputs the component passes it. React
 * makes a hook's state and refs at the first render, with the props there. So on Angular a hook's `useRef` whose first
 * value reads the hook's parameters (directly or through values made from them) is made at its first read, and its
 * `useState` likewise: otherwise the hook would start from the inputs' empty values (measured on the glow slider: value
 * 0 where React had 30).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compile } from '../../src/index.js';
import type { TargetResult } from '../../src/types.js';
import { compileAngular } from '../../src/targets/angular/ngc.js';
import { tempProject } from '../helpers.js';

async function angular(files: Record<string, string>, entry = 'Entry.tsx'): Promise<TargetResult> {
  const p = tempProject(files);
  try {
    const r = await compile(p.file(entry), { targets: ['angular'] });
    const ng = r.targets[0];
    assert.ok(ng, 'angular compiled');
    return ng;
  } finally {
    p.remove();
  }
}

test('Angular: a hook ref and state made from the hook parameters are made at their first read', async () => {
  const ng = await angular({
    'Entry.tsx': `
import { useCallback, useRef, useState } from 'react';
interface Live { value: number; dragging: boolean }
function useLive(options: { start?: number; min?: number }) {
  const { start, min = 0 } = options;
  const [value] = useState(start ?? min);
  const live = useRef<Live>({ value, dragging: false });
  const listeners = useRef(new Set<(l: Live) => void>());
  const subscribe = useCallback((fn: (l: Live) => void) => {
    listeners.current.add(fn);
    fn(live.current);
    return () => {
      listeners.current.delete(fn);
    };
  }, []);
  return { subscribe, get value() { return value; } };
}
export default function Entry({ start }: { start?: number }) {
  const live = useLive({ start });
  return <p>{live.value}</p>;
}
`,
  });
  assert.deepEqual(ng.diagnostics.filter((d) => d.severity === 'error').map((d) => d.message), []);
  const code = ng.files.find((f) => /entry\.ts$/.test(f.path))?.contents ?? '';
  // the state reads the parameters at its first read
  assert.match(code, /linkedSignal\(\(\) => untracked\(\(\) => start\(\) \?\? min\(\)\)\)/);
  // the ref is made at its first read, from the state as it is then
  assert.match(code, /let liveValue: Live \| undefined = undefined;/);
  assert.match(code, /const live = \(\): Live =>\s*\(liveValue \?\?= untracked\(/);
  assert.match(code, /fn\(live\(\)\)/);
  const { problems } = await compileAngular(ng.files);
  assert.deepEqual(problems.map((p) => `${p.path}: ${p.message}`), []);
});
