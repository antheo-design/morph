import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import { batch, compile } from '../../src/index.js';
import { typecheckWeb } from '../../src/typecheck/index.js';
import { FIXTURES, PACKAGE_ROOT, tempProject } from '../helpers.js';

/** A full garbage collection, for heap measurements (node:test gives no --expose-gc). */
function collect(): void {
  setFlagsFromString('--expose_gc');
  const gc = runInNewContext('gc') as () => void;
  gc();
  gc();
}

// The cause of the overnight corpus stall (see tests/site/integration/robustness-backgrounds.test.ts): every Vue type check left its SFCs in @vue/language-core's process-wide registry (2 to
// 25 MB a component), so a long batch grew until it ran out of memory.
test('Vue type checks do not keep memory from one check to the next', { timeout: 300_000 }, async () => {
  const compiled = await compile(join(PACKAGE_ROOT, 'benchmark', 'components', 'data-table.tsx'), { targets: ['vue'], typecheck: false });
  const vue = compiled.targets[0];
  assert.ok(vue?.validated, 'the Vue output passes its compiler');
  // warm: the engine, the library types and the caches meant to live for the process
  for (let i = 0; i < 3; i++) await typecheckWeb(vue.files, 'vue');
  collect();
  const before = process.memoryUsage().heapUsed;
  const rounds = 24;
  for (let i = 0; i < rounds; i++) await typecheckWeb(vue.files, 'vue');
  collect();
  const grown = (process.memoryUsage().heapUsed - before) / 1048576;
  // before the fix this grew by about 2 MB a check of this component (46 MB here), and far more on larger ones
  assert.ok(grown < 20, `heap grew ${grown.toFixed(1)} MB over ${rounds} checks`);
});

test('the type check can be left out of a compile (verify does), and is on by default', { timeout: 120_000 }, async () => {
  // a source with a type error of its own: the converted file keeps it, and only the type check sees it
  const project = tempProject({ 'Count.tsx': "export function Count() {\n  const count: number = 'three';\n  return <p>{count}</p>;\n}\n" });
  try {
    const file = project.file('Count.tsx');
    const checked = await compile(file, { targets: ['vue'] });
    const unchecked = await compile(file, { targets: ['vue'], typecheck: false });
    assert.ok(checked.targets[0]?.diagnostics.some((d) => d.code === 'type-error'), 'the default compile type-checks');
    assert.deepEqual(unchecked.targets[0]?.diagnostics.filter((d) => d.code === 'type-error'), []);
    assert.equal(unchecked.targets[0]?.validated, true, 'the output still goes through its compiler');
  } finally {
    project.remove();
  }
});

test('batch stops a file that runs past its time limit, reports it, and goes on with the next', { timeout: 300_000 }, async () => {
  const project = tempProject({});
  try {
    mkdirSync(join(project.dir, 'a'));
    mkdirSync(join(project.dir, 'b'));
    writeFileSync(join(project.dir, 'a', 'PressButton.tsx'), readFileSync(join(FIXTURES, 'PressButton.tsx'), 'utf8'));
    writeFileSync(join(project.dir, 'b', 'PressButton.tsx'), readFileSync(join(FIXTURES, 'PressButton.tsx'), 'utf8'));
    // a limit no compile meets: each file is stopped mid-way, in a thread that is then replaced
    const stopped = await batch(project.dir, { targets: ['vue'], fileTimeoutMs: 1 });
    assert.equal(stopped.entries.length, 2);
    for (const entry of stopped.entries) {
      assert.equal(entry.status, 'unsupported');
      assert.equal(entry.diagnostics[0]?.code, 'compile-timeout');
    }
    // the same files with the default limit compile normally (in the worker thread)
    const normal = await batch(project.dir, { targets: ['vue', 'svelte'] });
    assert.deepEqual(normal.entries.map((e) => e.file).sort(), ['a/PressButton.tsx', 'b/PressButton.tsx']);
    for (const entry of normal.entries) {
      assert.notEqual(entry.status, 'unsupported', JSON.stringify(entry.diagnostics.slice(0, 2)));
      assert.equal(entry.targets.vue.validated, true);
      assert.equal(entry.targets.svelte.validated, true);
    }
  } finally {
    project.remove();
  }
});
