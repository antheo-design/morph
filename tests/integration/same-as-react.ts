import assert from 'node:assert/strict';
import { compileFile } from '../../src/pipeline.js';
import type { CompileResult, WebTarget } from '../../src/types.js';
import { tempProject } from '../helpers.js';
import { plainly as angularly, playAngular } from '../readers/angular/beside.js';
import { CALLED, firstDifference, load, play, type Run } from '../readers/side-by-side.js';
import { playSvelte, plainly as sveltely } from '../readers/svelte/beside.js';
import { playVue, plainly as vuely } from '../readers/vue/beside.js';

const SIDES = {
  vue: { main: 'T.vue', run: playVue, plainly: vuely },
  svelte: { main: 'T.svelte', run: playSvelte, plainly: sveltely },
  angular: { main: 't.ts', run: playAngular, plainly: angularly },
} as const;

/** Converts `T.tsx`, whose component is `T`. */
export async function converted(code: string, targets: WebTarget[] = ['vue', 'svelte', 'angular']): Promise<CompileResult> {
  const project = tempProject({ 'T.tsx': code });
  return compileFile(project.file('T.tsx'), { root: project.dir, targets, typecheck: false }).finally(() => project.remove());
}

/** Converts a component and plays each output beside React: the same page and the same calls of `onLog` after every step. */
export async function sameAsReact(code: string, targets?: WebTarget[], actions = 10): Promise<void> {
  const props = code.includes('onLog') ? { onLog: CALLED } : {};
  const inReact = await play((await load(code, 'T.tsx', null)).default, props, actions);
  for (const x of (await converted(code, targets)).targets) {
    assert.deepEqual(x.diagnostics.filter((d) => d.severity !== 'info'), [], x.target);
    const files = Object.fromEntries(x.files.map((f) => [f.path, f.contents]));
    const { main, run, plainly } = SIDES[x.target as keyof typeof SIDES];
    // (a formatter breaks a long button over lines: a browser shows no space at either end of one)
    const shown = (run: Run): Run => ({ log: plainly(run).log.map((step) => ({ ...step, page: step.page.replace(/(<button[^>]*>) /g, '$1').replace(/ (?=<\/button>)/g, '') })) });
    const apart = firstDifference(shown(inReact), shown(await run({ files, main, props, actions, ownNames: { onLog: 'onLog' } })));
    assert.equal(apart, null, `${x.target} ${JSON.stringify(apart, null, 1)}\n${files[main]}`);
  }
}
