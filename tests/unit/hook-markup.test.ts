/**
 * A hook that returns markup among its values (`input: name ? <input type="hidden" … /> : null`, rendered as
 * `{ctl.input}`): the markup moves to where the component renders it, and the hook returns the values it reads instead.
 * A read of that member as a value is said, located.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compile } from '../../src/index.js';
import type { TargetResult } from '../../src/types.js';
import { assertAllCompile, tempProject } from '../helpers.js';

const loud = (tr: TargetResult): string => tr.diagnostics.filter((d) => d.severity !== 'info').map((d) => `${d.code}: ${d.message}`).join('\n');

const HOOK = [
  "import { useState, type ReactNode } from 'react';",
  'export interface Control {',
  '  value: number;',
  '  disabled: boolean;',
  '  set: (v: number) => void;',
  '  input: ReactNode;',
  '}',
  'export function useControl(options: { name?: string; disabled?: boolean }): Control {',
  '  const { name, disabled = false } = options;',
  '  const [committed, setCommitted] = useState(0);',
  '  return {',
  '    value: committed,',
  '    disabled,',
  '    set: (v: number) => setCommitted(v),',
  '    input: name ? <input type="hidden" name={name} value={committed} disabled={disabled} /> : null,',
  '  };',
  '}',
  '',
].join('\n');

const COMPONENT = [
  "import { useControl } from './use-control';",
  'export function Field({ name }: { name?: string }) {',
  '  const ctl = useControl({ name });',
  '  return (',
  '    <div>',
  '      <button type="button" onClick={() => ctl.set(ctl.value + 1)}>{ctl.value}</button>',
  '      {ctl.input}',
  '    </div>',
  '  );',
  '}',
  '',
].join('\n');

test('a hook returning markup: the markup is written where the component renders it, on every target', async () => {
  const p = tempProject({ 'use-control.tsx': HOOK, 'Field.tsx': COMPONENT });
  try {
    const r = await compile(p.file('Field.tsx'), { targets: ['vue', 'svelte', 'angular'] });
    for (const tr of r.targets) {
      assert.ok(tr.validated, `${tr.target}: ${loud(tr)}`);
      assert.equal(tr.status, 'clean', `${tr.target}: ${loud(tr)}`);
      assert.ok(!tr.diagnostics.some((d) => d.code === 'jsx-in-script'), tr.target);
      assertAllCompile(tr.target, tr.files);
      const said = tr.diagnostics.find((d) => d.code === 'hook-markup');
      assert.equal(said?.severity, 'info', tr.target);
      assert.match(said?.message ?? '', /useControl returns markup as "input": it is written where a component renders it, and useControl returns the values it reads \(inputName: name, value: committed, disabled\)/);
      const hook = tr.files.find((f) => /use-control/.test(f.path))?.contents ?? '';
      // the hook holds no markup; it returns the name the markup reads under a key of its own
      assert.doesNotMatch(hook, /<input|'input'|\binput: name\b/, tr.target);
      assert.match(hook, /inputName/, tr.target);
      const comp = tr.files.find((f) => /field\.(vue|svelte|ts)$/i.test(f.path))?.contents ?? '';
      if (tr.target === 'vue') assert.match(comp, /<input v-if="ctl\.inputName" type="hidden" :name="ctl\.inputName" :value="ctl\.value" :disabled="ctl\.disabled" \/>/, comp);
      if (tr.target === 'svelte') assert.match(comp, /\{#if ctl\.inputName\}<input type="hidden" name=\{ctl\.inputName\} value=\{ctl\.value\} disabled=\{ctl\.disabled\} \/>\{\/if\}/, comp);
      if (tr.target === 'angular') assert.match(comp, /@if \(ctl\.inputName\) \{\s*<input[^>]*type="hidden" \[attr\.name\]="ctl\.inputName" \[value\]="ctl\.value" \[disabled\]="ctl\.disabled">/, comp);
    }
  } finally {
    p.remove();
  }
});

test('a hook returning markup: a read of that member as a value is said, located', async () => {
  const p = tempProject({
    'use-control.tsx': HOOK,
    'Field.tsx': "import { useControl } from './use-control';\nexport function Field({ name }: { name?: string }) {\n  const ctl = useControl({ name });\n  const has = ctl.input !== null;\n  return <div data-has={has}>{ctl.input}</div>;\n}\n",
  });
  try {
    const r = await compile(p.file('Field.tsx'), { targets: ['vue', 'svelte', 'angular'], validate: false });
    for (const tr of r.targets) {
      const d = tr.diagnostics.find((x) => x.code === 'hook-markup' && x.severity === 'error');
      assert.ok(d, `${tr.target}: ${loud(tr)}`);
      assert.equal(d.line, 4);
      assert.match(d.message, /ctl\.input is markup useControl returns; it is written where the component renders it \(\{ctl\.input\}\), and here it is read as a value/);
      assert.equal(tr.status, 'unsupported');
    }
  } finally {
    p.remove();
  }
});
