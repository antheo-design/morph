import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { compileFile } from '../../src/pipeline.js';
import type { CompileResult } from '../../src/types.js';
import { tempProject } from '../helpers.js';
import { plainly as angularly, playAngular } from '../readers/angular/beside.js';
import { NO_PAGE } from '../readers/page.js';
import { firstDifference, load, play } from '../readers/side-by-side.js';
import { playSvelte, plainly as sveltely } from '../readers/svelte/beside.js';
import { playVue, plainly as vuely } from '../readers/vue/beside.js';

/** `list.map((x, i, all) => …)`: the third argument is the list, and it is worked out once however many rows there are. */
const list = (jsx: string): string => `import { useState } from 'react';
type Props = { rows: { id: string; n: number }[]; onWork: () => number };
export default function T({ rows, onWork }: Props) {
  const [least, setLeast] = useState(0);
  return <div><button onClick={() => setLeast(least + 1)}>{least}</button>${jsx}</div>;
}
`;
const PROPS = { rows: [{ id: 'a', n: 1 }, { id: 'b', n: 2 }, { id: 'c', n: 3 }] };

const LISTS: Record<string, string> = {
  'a prop': list('<ol>{rows.map((row, i, all) => <li key={row.id} aria-setsize={all.length}>{row.id}{i < all.length - 1 && ", "}</li>)}</ol>'),
  'a list that is worked out': list('<ol>{rows.filter((r) => r.n > least).map((row, i, all) => <li key={row.id}>{i + 1} of {all.length}, before {all[i - 1]?.id ?? "none"}</li>)}</ol>'),
  'a list written in place': list('<ol>{[least, 5, 6].map((x, i, all) => <li key={i} title={all.join(" ")}>{x}</li>)}</ol>'),
  'a member of an object that is handed on': list('<ol>{rows.map((row, i, all) => { const last = i === all.length - 1; const held = { all }; return <li key={row.id}>{last ? "last" : held.all.length}</li>; })}</ol>'),
  'a name that a function inside has again': list('<ol>{rows.map((row, i, all) => <li key={row.id}>{all.map((all) => all.id).join("")}{all.length}</li>)}</ol>'),
};

/** The list is not there at first: a value taken out of the test would read it all the same. */
const missing = (body: string): string => `import { useState } from 'react';
type Data = { rows: string[] };
export default function T() {
  const [data, setData] = useState<Data | null>(null);
  const [n, setN] = useState(0);
  const turn = () => { setN(n + 1); setData(data ? null : { rows: ['a', 'x', 'b', 'c'] }); };
${body}
}
`;
const ROW = '((r, i, all) => <span key={r}>{r}{i < all.length - 1 ? ", " : ""}</span>)';
const MISSING: Record<string, string> = {
  'behind a test': missing(`  return <div><button onClick={turn}>{n}</button>{data && data.rows.filter((r) => r !== 'x').map${ROW}}</div>;`),
  'in the other half of a choice': missing(`  return <div><button onClick={turn}>{n}</button>{!data ? <i>none</i> : n > 2 ? <b>{data.rows.length}</b> : data.rows.slice(1).map${ROW}}</div>;`),
  'after an early return': missing(`  if (!data) return <button onClick={turn}>load</button>;\n  return <div><button onClick={turn}>{n}</button>{data.rows.slice(1).map${ROW}}</div>;`),
};

async function converted(code: string, typecheck = false): Promise<CompileResult> {
  const project = tempProject({ 'T.tsx': code });
  try {
    return await compileFile(project.file('T.tsx'), { root: project.dir, targets: ['vue', 'svelte', 'angular'], typecheck });
  } finally {
    project.remove();
  }
}
const SIDES = {
  vue: { main: 'T.vue', run: playVue, plainly: vuely },
  svelte: { main: 'T.svelte', run: playSvelte, plainly: sveltely },
  angular: { main: 't.ts', run: playAngular, plainly: angularly },
} as const;

describe('the whole list in a row', () => {
  for (const [name, code] of Object.entries(LISTS)) {
    it(name, { skip: NO_PAGE }, async () => {
      const { targets } = await converted(code);
      const inReact = await play((await load(code, 'T.tsx', null)).default, PROPS, 8);
      for (const x of targets) {
        assert.deepEqual(x.diagnostics.filter((d) => d.severity === 'error'), [], x.target);
        const files = Object.fromEntries(x.files.map((f) => [f.path, f.contents]));
        const { main, run, plainly } = SIDES[x.target as keyof typeof SIDES];
        const apart = firstDifference(plainly(inReact), plainly(await run({ files, main, props: PROPS, actions: 8 })));
        assert.equal(apart, null, `${JSON.stringify(apart, null, 1)}\n${files[main]}`);
      }
    });
  }

  for (const [name, code] of Object.entries(MISSING)) {
    it(`stays behind what it stood behind: ${name}`, { skip: NO_PAGE }, async () => {
      const { targets } = await converted(code, true);
      const inReact = await play((await load(code, 'T.tsx', null)).default, {}, 6);
      for (const x of targets) {
        assert.deepEqual(x.diagnostics, [], x.target);
        const files = Object.fromEntries(x.files.map((f) => [f.path, f.contents]));
        const { main, run, plainly } = SIDES[x.target as keyof typeof SIDES];
        const apart = firstDifference(plainly(inReact), plainly(await run({ files, main, props: {}, actions: 6 })));
        assert.equal(apart, null, `${JSON.stringify(apart, null, 1)}\n${files[main]}`);
      }
    });
  }

  it('is worked out once, not for each row', async () => {
    const { targets } = await converted(LISTS['a list that is worked out']!);
    for (const x of targets) assert.equal(x.files.map((f) => f.contents).join('\n').split('.filter(').length - 1, 1, x.target);
  });

  it('is refused where it belongs to another row, with the line', async () => {
    const nested = list('<ol>{rows.map((row) => <li key={row.id}>\n{row.id.split("").map((c, i, all) => <b key={i}>{all.length}</b>)}</li>)}</ol>');
    for (const x of (await converted(nested)).targets) assert.deepEqual(x.diagnostics.filter((d) => d.code === 'map-list').map((d) => [d.severity, d.line]), [['error', 6]], x.target);
  });
});
