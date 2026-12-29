import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compile } from '../../src/index.js';
import { assertAllCompile, tempProject } from '../helpers.js';

const FILES = {
  'use-pulse.ts': [
    "import { useEffect, useState } from 'react';",
    'export function usePulse({ speed = 1, paused }: { speed?: number; paused: boolean }, scale: number, onTick: (n: number) => void) {',
    '  const [n, setN] = useState(0);',
    '  const period = 1000 / speed;',
    '  useEffect(() => {',
    '    if (paused) return;',
    '    const id = setInterval(() => { setN((v) => v + 1); onTick(n); }, period);',
    '    return () => clearInterval(id);',
    '  }, [paused, period]);',
    '  return { size: n * scale, period };',
    '}',
    '',
  ].join('\n'),
  'Pulse.tsx': [
    "import { usePulse } from './use-pulse';",
    'export function Pulse({ speed = 2, paused = false, scale = 3 }: { speed?: number; paused?: boolean; scale?: number }) {',
    '  const { size } = usePulse({ speed, paused }, scale, () => undefined);',
    '  return <i style={{ width: size }} />;',
    '}',
    '',
  ].join('\n'),
};

test('hook arguments stay live: the hook reads its options where it uses them, callers pass getters', async () => {
  const p = tempProject(FILES);
  try {
    const r = await compile(p.file('Pulse.tsx'), { targets: ['vue', 'svelte', 'angular'] });
    for (const tr of r.targets) {
      assert.ok(tr.validated, `${tr.target}: ${JSON.stringify(tr.diagnostics)}`);
      assert.ok(!tr.diagnostics.some((d) => d.code === 'hook-args-once'), `${tr.target} still reads the arguments once`);
      assertAllCompile(tr.target, tr.files);
      const hook = tr.files.find((f) => /use-pulse/.test(f.path))?.contents ?? '';
      // the options object is read where used (with the default), the plain value through a getter; the callback stays
      assert.match(hook, /export function usePulse\(\s*options: \{/, tr.target);
      assert.match(hook, /options\.speed \?\? 1/, tr.target);
      assert.match(hook, /options\.paused/, tr.target);
      assert.match(hook, /scale: \(\) => number/, tr.target);
      assert.match(hook, /scale\(\)/, tr.target);
      assert.match(hook, /onTick: \(n: number\) => void/, tr.target);
      // a value derived from the options follows them, and the effect re-runs when a live option changes
      if (tr.target === 'vue') {
        assert.match(hook, /const period = computed\(\(\) => 1000 \/ \(options\.speed \?\? 1\)\)/);
        assert.match(hook, /watch\(\s*\[\(\) => options\.paused, \(\) => period\.value\]/);
      }
      if (tr.target === 'svelte') {
        assert.match(hook, /const period = \$derived\(1000 \/ \(options\.speed \?\? 1\)\)/);
        assert.match(hook, /const optionsPaused = \$derived\(options\.paused\);\s*\$effect\(\(\) => \{\s*optionsPaused;\s*period;/);
      }
      if (tr.target === 'angular') {
        assert.match(hook, /const period = computed\(\(\) => 1000 \/ \(options\.speed \?\? 1\)\)/);
        // `options.paused` reads whatever the caller worked it out from: a computed value passes on only another answer
        assert.match(hook, /const optionsPaused = computed\(\(\) => options\.paused\);\s*afterRenderEffect\(\(onCleanup\) => \{\s*optionsPaused\(\);\s*period\(\);/);
      }
      const comp = tr.files.find((f) => /pulse\.(vue|svelte|ts)$/i.test(f.path) && !/use-pulse/.test(f.path))?.contents ?? '';
      if (tr.target === 'angular') assert.match(comp, /live\(\{\s*speed: \(\) => this\.speed\(\),\s*paused: \(\) => this\.paused\(\)/, 'Angular builds the live options from its signals, one getter per value');
      else {
        assert.match(comp, /get speed\(\) \{\s*return speed;?\s*\}/, tr.target);
        assert.match(comp, /get paused\(\) \{\s*return paused;?\s*\}/, tr.target);
      }
      assert.match(comp, /\(\) => (this\.)?scale\(?\)?/, `${tr.target} passes the value as a getter`);
    }
  } finally {
    p.remove();
  }
});
