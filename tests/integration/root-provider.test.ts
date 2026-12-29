import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { compileFile } from '../../src/pipeline.js';
import { tempProject } from '../helpers.js';
import { plainly as angularly, playAngular } from '../readers/angular/beside.js';
import { NO_PAGE } from '../readers/page.js';
import { firstDifference, load, play } from '../readers/side-by-side.js';
import { playSvelte, plainly as sveltely } from '../readers/svelte/beside.js';
import { playVue, plainly as vuely } from '../readers/vue/beside.js';

/** A context provider is no element of its own: whatever number of children it has all stand where it stood. */
const themed = (jsx: string): string => `import { createContext, useContext, useState } from 'react';
const Tone = createContext('none');
const Size = createContext(1);
function Label() { return <i>{useContext(Tone)}{useContext(Size)}</i>; }
export default function T({ words }: { words: string[] }) {
  const [tone, setTone] = useState('a');
  return ${jsx};
}
`;
const GO = "<button type=\"button\" onClick={() => setTone(tone === 'a' ? 'b' : 'a')}>go</button>";

const ROOTS: Record<string, string> = {
  'at the root, with several children': themed(`<Tone.Provider value={tone}>${GO}<Label /><p>one</p></Tone.Provider>`),
  'with words, a condition and a list among them': themed(`<Tone.Provider value={tone}>${GO}tail{tone === 'b' && <Label />}{words.map((w) => <b key={w}>{w}</b>)}</Tone.Provider>`),
  'one right inside another': themed(`<Tone.Provider value={tone}><Size.Provider value={tone === 'a' ? 1 : 2}>${GO}<Label /></Size.Provider><p>after</p></Tone.Provider>`),
  "as React 19 writes it, beside another element's": themed(`<div><Tone value={tone}>${GO}<Label /></Tone><p>after</p></div>`),
  'with one child, as before': themed(`<Tone.Provider value={tone}><section>${GO}<Label /></section></Tone.Provider>`),
};

const SIDES = {
  vue: { main: 'T.vue', run: playVue, plainly: vuely },
  svelte: { main: 'T.svelte', run: playSvelte, plainly: sveltely },
  angular: { main: 't.ts', run: playAngular, plainly: angularly },
} as const;
const PROPS = { words: ['x', 'y'] };

describe('every child of a provider is there', () => {
  for (const [name, code] of Object.entries(ROOTS)) {
    it(name, { skip: NO_PAGE }, async () => {
      const project = tempProject({ 'T.tsx': code });
      const { targets } = await compileFile(project.file('T.tsx'), { root: project.dir, targets: ['vue', 'svelte', 'angular'], typecheck: false }).finally(() => project.remove());
      const inReact = await play((await load(code, 'T.tsx', null)).default, PROPS, 6);
      for (const x of targets) {
        assert.deepEqual(x.diagnostics.filter((d) => d.severity === 'error'), [], x.target);
        const files = Object.fromEntries(x.files.map((f) => [f.path, f.contents]));
        const { main, run, plainly } = SIDES[x.target as keyof typeof SIDES];
        const apart = firstDifference(plainly(inReact), plainly(await run({ files, main, props: PROPS, actions: 6 })));
        assert.equal(apart, null, `${x.target}: ${JSON.stringify(apart, null, 1)}\n${files[main]}`);
      }
    });
  }
});
