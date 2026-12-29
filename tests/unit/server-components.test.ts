/**
 * React's server and suspense features on every web target: an async component (a Server Component) is refused, located,
 * before anything renders wrongly; `use()`, `lazy()`, `'use server'` and error boundaries stay refused; a `'use client'`
 * file converts and the directive is not printed; `<Suspense>` renders its children (nothing converted suspends). And a
 * render statement that cannot become a value is said to run once at setup, which is what each target does with it.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compile } from '../../src/index.js';
import type { TargetResult } from '../../src/types.js';
import { tempProject } from '../helpers.js';

const WEB = ['vue', 'svelte', 'angular'] as const;
const loud = (tr: TargetResult): string => tr.diagnostics.filter((d) => d.severity !== 'info').map((d) => `${d.code}: ${d.message}`).join('\n');

async function each(name: string, code: string, check: (tr: TargetResult) => void): Promise<void> {
  const p = tempProject({ [name]: code });
  try {
    const r = await compile(p.file(name), { targets: [...WEB] });
    assert.equal(r.targets.length, 3);
    for (const tr of r.targets) check(tr);
  } finally {
    p.remove();
  }
}

test('an async component is refused on every target, located, with what to do instead', async () => {
  const code = "async function load(): Promise<string[]> {\n  return ['a', 'b'];\n}\nexport default async function Page() {\n  const data = await load();\n  return <ul>{data.map((d) => <li key={d}>{d}</li>)}</ul>;\n}\n";
  await each('Page.tsx', code, (tr) => {
    assert.equal(tr.status, 'unsupported', tr.target);
    const d = tr.diagnostics.find((x) => x.code === 'async-component');
    assert.ok(d, `${tr.target}: ${loud(tr)}`);
    assert.equal(d.severity, 'error');
    assert.equal(d.line, 4);
    assert.match(d.message, /Page is an async component \(a React Server Component that awaits while it renders\)/);
    assert.match(d.message, /pass it in as props/);
  });
});

test('use(), lazy() of a path worked out when it runs, a class (error boundary) and a use-server file stay refused on every target', async () => {
  const cases: [string, string, string][] = [
    ['Names.tsx', "import { use } from 'react';\nexport default function Names({ names }: { names: Promise<string[]> }) {\n  const list = use(names);\n  return <ul>{list.map((d) => <li key={d}>{d}</li>)}</ul>;\n}\n", 'react-use'],
    ['Wrap.tsx', "import { lazy } from 'react';\nconst from = './Inner';\nconst Inner = lazy(() => import(from));\nexport default function Wrap() {\n  return <div><Inner /></div>;\n}\n", 'react-runtime'],
    ['Boundary.tsx', "import { Component, type ReactNode } from 'react';\nexport default class Boundary extends Component<{ children: ReactNode }, { failed: boolean }> {\n  state = { failed: false };\n  static getDerivedStateFromError() {\n    return { failed: true };\n  }\n  render() {\n    return this.state.failed ? <p>failed</p> : this.props.children;\n  }\n}\n", 'class-component'],
    ['Form.tsx', "'use server';\nexport async function save(name: string) {\n  return name.length;\n}\nexport default function Form() {\n  return <form><input name=\"n\" /></form>;\n}\n", 'server-action'],
  ];
  for (const [name, code, expected] of cases) {
    await each(name, code, (tr) => {
      assert.equal(tr.status, 'unsupported', `${name} ${tr.target}`);
      assert.ok(tr.diagnostics.some((d) => d.code === expected && d.severity === 'error'), `${name} ${tr.target}: ${loud(tr)}`);
    });
  }
});

test("a 'use client' file converts, and the directive is not printed", async () => {
  const code = "'use client';\nimport { useState } from 'react';\nexport default function Counter() {\n  const [n, setN] = useState(0);\n  return <button onClick={() => setN(n + 1)}>{n}</button>;\n}\n";
  await each('Counter.tsx', code, (tr) => {
    assert.equal(tr.status, 'clean', `${tr.target}: ${loud(tr)}`);
    assert.ok(tr.validated, tr.target);
    assert.doesNotMatch(tr.files.map((f) => f.contents).join('\n'), /use client/, tr.target);
  });
});

test('<Suspense> renders its children on every target, and says its fallback is left out', async () => {
  const code = "import { Suspense } from 'react';\nexport default function Wrap() {\n  return <section><Suspense fallback={<p>loading</p>}><p>inner</p></Suspense></section>;\n}\n";
  await each('Wrap.tsx', code, (tr) => {
    assert.equal(tr.status, 'clean', `${tr.target}: ${loud(tr)}`);
    assert.ok(tr.validated, tr.target);
    const text = tr.files.map((f) => f.contents).join('\n');
    assert.doesNotMatch(text, /Suspense|loading/, tr.target);
    assert.match(text, /<p>inner<\/p\s*>/, tr.target);
    const d = tr.diagnostics.find((x) => x.code === 'suspense');
    assert.equal(d?.severity, 'info', tr.target);
    assert.match(d?.message ?? '', /<Suspense> renders its children: nothing in the converted output suspends .* its fallback would never show and is left out/);
  });
});

test('a render statement that changes an outside value is said to run once at setup, and each target runs it once there', async () => {
  const code = 'let renders = 0;\nexport function Count({ n }: { n: number }) {\n  renders += 1;\n  return <b data-renders={renders}>{n}</b>;\n}\n';
  await each('Count.tsx', code, (tr) => {
    const said = tr.diagnostics.filter((d) => d.code === 'render-statement');
    // one warning, from lowering: the targets do not repeat it
    assert.equal(said.length, 1, `${tr.target}: ${loud(tr)}`);
    assert.equal(said[0]?.severity, 'warning');
    assert.match(said[0]?.message ?? '', /runs once at setup in the target, not on every render: it changes renders, declared outside the component/);
    const text = tr.files.find((f) => /count\.(vue|svelte|ts)$/i.test(f.path))?.contents ?? '';
    // at the top level of the setup code (not in a watcher, an effect or a computed value): it runs once
    if (tr.target === 'vue') assert.match(text, /<script setup lang="ts">[\s\S]*\nrenders \+= 1;\n[\s\S]*<\/script>/, text);
    if (tr.target === 'svelte') assert.match(text, /<script lang="ts">[\s\S]*\nrenders \+= 1;\n[\s\S]*<\/script>/, text);
    if (tr.target === 'angular') assert.match(text, /constructor\(\) \{\s*renders \+= 1;\s*\}/, text);
    assert.doesNotMatch(text, /(watch|watchEffect|\$effect|\$effect\.pre|effect|computed|\$derived)\([^;]*renders \+= 1/, tr.target);
  });
});
