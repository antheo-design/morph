/**
 * Markup a prop's data holds, written in a component (`art={ink ? { list: draw(1), done: <i/> } : undefined}`): each
 * piece is a value of the component (a Svelte snippet of its markup, a Vue functional component of its setup that reads
 * the component's state where it renders), and the data passes its name. Angular reports it; a loop row's markup, which
 * reads the row's names, stays reported everywhere.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compile } from '../../src/index.js';
import { compileAngular } from '../../src/targets/angular/ngc.js';
import type { TargetResult } from '../../src/types.js';
import { assertAllCompile, tempProject } from '../helpers.js';

const CARD = `import type { ReactNode } from 'react';
export interface Art { list?: ReactNode; done?: ReactNode }
export function Card({ art, done = false }: { art?: Art; done?: boolean }) {
  return <div className="card">{done ? art?.done : art?.list}</div>;
}
`;

const DEMO = `import { useState } from 'react';
import { Card } from './Card';
export function Demo({ ink = true }: { ink?: boolean }) {
  const [count, setCount] = useState(0);
  const draw = (n: number) => <b className="n">{n}</b>;
  return (
    <section>
      <button type="button" onClick={() => setCount(count + 1)}>more</button>
      <Card art={ink ? { list: draw(1), done: <i>done {count}</i> } : undefined} />
    </section>
  );
}
`;

const jsxErrors = (r: TargetResult): string[] => r.diagnostics.filter((d) => d.severity === 'error').map((d) => `${d.code}: ${d.message}`);

test('markup in a prop\'s data becomes values of the component: Svelte snippets, Vue functional components', async () => {
  const p = tempProject({ 'Card.tsx': CARD, 'Demo.tsx': DEMO });
  try {
    const r = await compile(p.file('Demo.tsx'), { targets: ['vue', 'svelte', 'angular'] });
    const [vue, svelte, angular] = r.targets;
    assert.ok(vue && svelte && angular);
    for (const tr of [vue, svelte]) {
      assert.deepEqual(jsxErrors(tr), [], tr.target);
      assert.ok(tr.validated, tr.target);
      assertAllCompile(tr.target, tr.files);
      assert.deepEqual(tr.diagnostics.filter((d) => d.code === 'type-error').map((d) => d.message), [], tr.target);
    }
    const sv = svelte.files.find((f) => f.path.endsWith('Demo.svelte'))?.contents ?? '';
    assert.match(sv, /art=\{ink \? \{\s*list: artList,\s*done: artDone\s*\} : undefined\}/);
    assert.match(sv, /\{#snippet artList\(\)\}<b class="n">\{1\}<\/b>\{\/snippet\}/);
    assert.match(sv, /\{#snippet artDone\(\)\}<i>done \{count\}<\/i>\{\/snippet\}/);
    const vu = vue.files.find((f) => f.path.endsWith('Demo.vue'))?.contents ?? '';
    assert.match(vu, /import \{[^}]*\bh\b[^}]*\} from 'vue'/);
    assert.match(vu, /const artList: FunctionalComponent = \(\) =>\s*h\(\s*'b',\s*\{\s*class: 'n',?\s*\},\s*\[1\],?\s*\);/);
    // it reads the state where it renders: the ref's value, so the markup follows it
    assert.match(vu, /const artDone: FunctionalComponent = \(\) => h\('i', null, \['done ', count\.value\]\);/);
    assert.match(vu, /:art="\s*ink\s*\?\s*\{\s*list: artList,\s*done: artDone,?\s*\}\s*:\s*undefined\s*"/);
    // the receiving component renders a function as markup, anything else as text
    assert.match(vue.files.find((f) => f.path.endsWith('Card.vue'))?.contents ?? '', /<component :is="/);
    // Angular: said, and the data passes undefined in each one's place
    assert.ok(angular.diagnostics.some((d) => d.code === 'jsx-in-expression' && /Demo passes data holding markup \(artList, artDone\): Angular holds each piece as an <ng-template> of Demo only where the component receiving the data renders it as a template, and here /.test(d.message)));
    // a refused file is not run through the compiler by the pipeline; its output still compiles
    assert.equal(angular.validated, false);
    assert.deepEqual((await compileAngular(angular.files, false, p.dir)).problems, []);
  } finally {
    p.remove();
  }
});

test('markup in the data of a loop row reads the row: still reported', async () => {
  const p = tempProject({
    'Card.tsx': CARD,
    'Rows.tsx': `import { Card } from './Card';\nexport function Rows({ items }: { items: string[] }) {\n  return <ul>{items.map((item) => <li key={item}><Card art={{ list: <b>{item}</b> }} /></li>)}</ul>;\n}\n`,
  });
  try {
    const r = await compile(p.file('Rows.tsx'), { targets: ['svelte'] });
    const sv = r.targets[0];
    assert.ok(sv);
    assert.ok(sv.diagnostics.some((d) => d.severity === 'error' && /^jsx-/.test(d.code)), sv.diagnostics.map((d) => d.code).join(', '));
    assert.doesNotMatch(sv.files.map((f) => f.contents).join('\n'), /\{#snippet artList/);
  } finally {
    p.remove();
  }
});
