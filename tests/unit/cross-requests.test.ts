/**
 * Requests between the shared and the Angular rounds: the project root reaches Angular's compile step through the
 * pipeline; a refused file is not compiled; a derived value keeps its `as T`; a hook's options object with a member
 * named `current` stays a value passed live; `children` tested in class code on Angular; the React-library
 * placeholders on Angular; the wording of the markup-value refusals on Angular.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compile } from '../../src/index.js';
import { compileAngular } from '../../src/targets/angular/ngc.js';
import type { TargetResult } from '../../src/types.js';
import { assertAllCompile, tempProject } from '../helpers.js';

const loud = (tr: TargetResult): string => tr.diagnostics.filter((d) => d.severity !== 'info').map((d) => `${d.code}: ${d.message}`).join('\n');

test('Angular: the pipeline compiles the output against the source project (its node_modules and tsconfig paths)', async () => {
  const p = tempProject({
    'node_modules/tiny-tone/package.json': '{ "name": "tiny-tone", "version": "1.0.0", "types": "./index.d.ts", "main": "./index.js" }\n',
    'node_modules/tiny-tone/index.d.ts': 'export declare function toneClass(tone: string): string;\n',
    'node_modules/tiny-tone/index.js': 'export function toneClass(tone) { return "tone-" + tone; }\n',
    'Entry.tsx': "import { toneClass } from 'tiny-tone';\nexport default function Badge({ label }: { label: string }) {\n  return <span className={toneClass('soft')}>{label}</span>;\n}\n",
  });
  try {
    const r = await compile(p.file('Entry.tsx'), { targets: ['angular'] });
    const ng = r.targets[0];
    assert.ok(ng);
    assert.ok(ng.validated, loud(ng));
    assert.equal(ng.status, 'clean', loud(ng));
  } finally {
    p.remove();
  }
});

test('Angular: a file already refused is not run through the compiler, and says so by validated: false', async () => {
  const p = tempProject({
    'Entry.tsx': "import { Star } from 'lucide-react';\nexport const TABS = [{ id: 'a', icon: <Star size={14} /> }, { id: 'b', icon: null }];\nexport default function Tabs() {\n  return <ul>{TABS.map((t) => <li key={t.id}>{t.icon}</li>)}</ul>;\n}\n",
  });
  try {
    const r = await compile(p.file('Entry.tsx'), { targets: ['angular'] });
    const ng = r.targets[0];
    assert.ok(ng);
    assert.equal(ng.status, 'unsupported');
    assert.equal(ng.validated, false);
    assert.ok(!ng.diagnostics.some((d) => d.code === 'validation-failed'), loud(ng));
    // the refusal says why this markup has no Angular form: the template bank needs a component that receives the data,
    // and here the file's own template reads it
    const why = ng.diagnostics.find((d) => d.code === 'module-jsx')?.message ?? '';
    assert.match(why, /outside any component\. Angular renders such markup from a template bank only where every component that receives the data renders it as markup, and here no component of the file passes it to a component\./);
    assert.match(why, /Not converted; each value is declared null\./);
    // its output still compiles
    assert.deepEqual((await compileAngular(ng.files, false, p.dir)).problems, []);
  } finally {
    p.remove();
  }
});

test('a derived value keeps its type assertion (`[…].filter(Boolean) as Step[]`) on every target', async () => {
  const p = tempProject({
    'Steps.tsx':
      "type Step = { label: string; date: string };\nexport function Steps({ a, b }: { a: string; b?: string }) {\n  const steps = [{ label: 'one', date: a }, b && { label: 'two', date: b }].filter(Boolean) as Step[];\n  return <ol>{steps.map((s) => <li key={s.label}>{s.label} {s.date}</li>)}</ol>;\n}\n",
  });
  try {
    const r = await compile(p.file('Steps.tsx'), { targets: ['vue', 'svelte', 'angular'] });
    for (const tr of r.targets) {
      assert.ok(tr.validated, `${tr.target}: ${loud(tr)}`);
      assert.equal(tr.status, 'clean', `${tr.target}: ${loud(tr)}`);
      assertAllCompile(tr.target, tr.files);
      assert.match(tr.files.map((f) => f.contents).join('\n'), /\]\.filter\(Boolean\) as Step\[\]/, tr.target);
    }
  } finally {
    p.remove();
  }
});

const SHELF = {
  'use-shelf.ts': [
    "import { useEffect, useLayoutEffect, useRef } from 'react';",
    'export type Options = { ids: string[]; current: string | null };',
    'export function useShelf(o: Options) {',
    '  const live = useRef(o);',
    '  useLayoutEffect(() => {',
    '    live.current = o;',
    '  });',
    '  useEffect(() => {',
    '    if (!o.current) return;',
    '    const at = o.ids.indexOf(o.current);',
    '    const id = setTimeout(() => console.info(live.current.ids[at]), 10);',
    '    return () => clearTimeout(id);',
    '  }, [o.current]);',
    '  return { count: o.ids.length };',
    '}',
    '',
  ].join('\n'),
  'Shelf.tsx': [
    "import { useShelf } from './use-shelf';",
    'export function Shelf({ ids, current }: { ids: string[]; current: string | null }) {',
    '  const { count } = useShelf({ ids, current });',
    '  return <p>{count}</p>;',
    '}',
    '',
  ].join('\n'),
};

test("a hook's options object with a member named `current` is a value passed live, not a ref box (for-ir §26)", async () => {
  const p = tempProject(SHELF);
  try {
    const r = await compile(p.file('Shelf.tsx'), { targets: ['vue', 'svelte', 'angular'] });
    for (const tr of r.targets) {
      assert.ok(tr.validated, `${tr.target}: ${loud(tr)}`);
      assert.ok(!tr.diagnostics.some((d) => d.code === 'hook-args-once'), `${tr.target}: ${loud(tr)}`);
      assertAllCompile(tr.target, tr.files);
      const hook = tr.files.find((f) => /use-shelf/.test(f.path))?.contents ?? '';
      // read through the caller's getter where used, never kept at setup: the latest-value ref reads the argument itself
      assert.match(hook, /export function useShelf\(o: \(\) => Options\)/, tr.target);
      assert.doesNotMatch(hook, /\blive\b/, `${tr.target}: the latest-value ref is gone\n${hook}`);
      assert.match(hook, /o\(\)\.ids\[at\]/, tr.target);
      const comp = tr.files.find((f) => /shelf\.(vue|svelte|ts)$/i.test(f.path) && !/use-shelf/.test(f.path))?.contents ?? '';
      // Angular builds the options when the hook reads them, after the inputs are set (not in the field initializer)
      if (tr.target === 'angular') assert.match(comp, /useShelf\(\(\) => \(\{\s*ids: this\.ids\(\),\s*current: this\.current\(\)/, comp);
      else assert.match(comp, /useShelf\(\(\) => \(\{\s*ids/, comp);
    }
  } finally {
    p.remove();
  }
});

test('Angular: `children` tested in a memo asks the input that says whether any were given (nothing undeclared is named)', async () => {
  const p = tempProject({
    'Err.tsx': [
      "import { useMemo, type ReactNode } from 'react';",
      'export function Err({ children, errors }: { children?: ReactNode; errors?: { message?: string }[] }) {',
      '  const content = useMemo(() => {',
      '    if (children) return children;',
      '    if (!errors?.length) return null;',
      '    const unique = [...new Map(errors.map((e) => [e.message, e])).values()];',
      '    if (unique.length == 1) return unique[0]?.message;',
      '    return <ul>{unique.map((e, i) => <li key={i}>{e.message}</li>)}</ul>;',
      '  }, [children, errors]);',
      '  if (!content) return null;',
      '  return <div role="alert">{content}</div>;',
      '}',
      '',
    ].join('\n'),
  });
  try {
    const r = await compile(p.file('Err.tsx'), { targets: ['angular'] });
    const ng = r.targets[0];
    assert.ok(ng);
    const code = ng.files.find((f) => f.path === 'err.ts')?.contents ?? '';
    // asked where it is drawn: around the element, and for what stands in it
    assert.match(code, /@if \(!\(hasChildren\(\) \?/, loud(ng));
    assert.match(code, /@if \(hasChildren\(\)\) \{\s*<ng-content \/>/, code);
    assert.match(code, /readonly hasChildren = input/, code);
    assert.doesNotMatch(code.replace(/@Component\([\s\S]*?\}\)\nexport/, ''), /\bchildren\b/, code);
    assert.deepEqual((await compileAngular(ng.files, false, p.dir)).problems, []);
  } finally {
    p.remove();
  }
});

test('Angular takes the React-library placeholders: a value imported from a file that reads the library converts', async () => {
  const p = tempProject({
    'notify.ts': "import { toast } from 'sonner';\nexport const tone = 'soft';\nexport function notify(text: string) {\n  toast(text);\n}\n",
    'Entry.tsx': "import { tone } from './notify';\nexport default function Badge() {\n  return <b data-tone={tone}>hi</b>;\n}\n",
  });
  try {
    const r = await compile(p.file('Entry.tsx'), { targets: ['angular'] });
    const ng = r.targets[0];
    assert.ok(ng);
    const lib = ng.diagnostics.find((d) => d.code === 'react-library');
    assert.equal(lib?.severity, 'warning', loud(ng));
    assert.match(lib?.message ?? '', /notify is not converted/);
    assert.ok(ng.validated, loud(ng));
    assert.equal(ng.status, 'partial', loud(ng));
    const code = ng.files.find((f) => f.path === 'notify.ts')?.contents ?? '';
    assert.doesNotMatch(code, /from 'sonner'/);
    assert.match(code, /const toast = \(\.\.\._args: unknown\[\]\) => undefined;/);
  } finally {
    p.remove();
  }
});
