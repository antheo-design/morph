import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compileFile } from '../../src/pipeline.js';
import type { WebTarget } from '../../src/types.js';
import { tempProject } from '../helpers.js';

/** Components loaded when they are first shown come with the file that shows them, and the compiler says so. */
const PARTS = {
  'chart.tsx': `export default function Chart() {\n  return <p>chart</p>;\n}\n`,
  'notes.tsx': `export function Notes({ n }: { n: number }) {\n  return <p>notes {n}</p>;\n}\n`,
};

async function converted(source: string, target: WebTarget) {
  const project = tempProject({ ...PARTS, 'App.tsx': source });
  try {
    const { targets } = await compileFile(project.file('App.tsx'), { targets: [target] });
    const { status, diagnostics, files } = targets[0]!;
    return { status, diagnostics, code: files.map((f) => f.contents).join('\n') };
  } finally {
    project.remove();
  }
}

for (const target of ['vue', 'svelte', 'angular'] as const) {
  test(`lazy, a named export of a module, next/dynamic and a table of pages on ${target}`, async () => {
    const { status, diagnostics, code } = await converted(
      `import { lazy, Suspense, useState } from 'react';
import dynamic from 'next/dynamic';
const Notes = lazy(() => import('./notes').then((m) => ({ default: m.Notes })));
const More = dynamic(() => import('./notes').then(({ Notes }) => Notes), { ssr: false, loading: () => <i>wait</i> });
const pages = { chart: lazy(() => import('./chart')) };
export function App() {
  const [open, setOpen] = useState(false);
  const Page = pages.chart;
  return (
    <div>
      <button onClick={() => setOpen(!open)}>Turn</button>
      <Suspense fallback={<b>Loading</b>}><Notes n={1} />{open ? <More n={2} /> : <Page />}</Suspense>
    </div>
  );
}
`,
      target
    );
    assert.deepEqual(diagnostics.filter((d) => d.severity !== 'info'), []);
    assert.equal(status, 'clean');
    const told = diagnostics.filter((d) => d.code === 'lazy').map((d) => d.message.split(' ')[0]);
    assert.deepEqual(told.sort(), ['Chart', 'More', 'Notes']);
    assert.match(code, /notes/);
    assert.match(code, /chart/);
    assert.doesNotMatch(code, /next\/dynamic|\blazy\(|Loading|wait<\/i>/);
  });

  test(`a component loaded from a path that is not written out is said on ${target}`, async () => {
    const { status } = await converted(`import { lazy } from 'react';\nconst at = (name: string) => lazy(() => import(\`./\${name}\`));\nconst Chart = at('chart');\nexport function App() {\n  return <div><Chart /></div>;\n}\n`, target);
    assert.notEqual(status, 'clean');
  });
}
