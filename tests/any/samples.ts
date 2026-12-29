import { convertAny, type AnyResult, type AnyTarget } from '../../src/any/index.js';
import { firstDifference, type Difference, type Run } from '../readers/side-by-side.js';
import { playReact, type Files } from '../readers/bundled.js';
import { plainly as comparable, playVue, unitsOf } from '../readers/vue/beside.js';
import { runnable, samples, type Source } from '../readers/vue/samples.js';
import { tempProject } from '../helpers.js';

export { samples };

/** The Vue samples of the reader's tests, converted. */
export async function convertSample({ files, main }: Source, targets: AnyTarget[]): Promise<AnyResult> {
  const project = tempProject(files);
  try {
    return await convertAny(project.file(main), { root: project.dir, targets, typecheck: false });
  } finally {
    project.remove();
  }
}

export const filesOf = (result: AnyResult, target: AnyTarget): Files => Object.fromEntries((result.targets.find((t) => t.target === target)?.files ?? []).map((f) => [f.path, f.contents]));

/** Spaces where a block begins or ends come from how a file is laid out in lines, and nobody sees them. */
const BLOCK = '(?:main|div|p|section|article|header|footer|form|fieldset|label|ul|ol|li|h[1-6]|button|summary|td|th|option)';
const seen = (run: Run): Run => ({ log: run.log.map((l) => ({ ...l, page: l.page.replace(new RegExp(`(<${BLOCK}(?:\\s[^>]*)?>)\\s+`, 'g'), '$1').replace(new RegExp(`\\s+(</${BLOCK}>)`, 'g'), '$1') })) });

/** Plays the original in Vue and what was written in its own framework; null when both do the same. */
export async function difference(source: Source, result: AnyResult, target: 'react' | 'vue'): Promise<Difference | null> {
  const files = filesOf(result, target);
  const original = runnable(source, unitsOf(source.files));
  // a component with a name of its own gets a file of that name
  const named = source.main.replace(/\.vue$/, target === 'vue' ? '.vue' : '.tsx');
  const main = named in files ? named : result.targets.find((t) => t.target === target)!.files.find((f) => f.kind === 'component')!.path;
  const written = { ...original, files, main };
  // one after the other: both use the same page
  const before = comparable(await playVue(original));
  const after = comparable(await (target === 'react' ? playReact(written) : playVue({ ...written, ownNames: runnable({ ...source, files, main }).ownNames })));
  if (/^<main[^>]*><\/main>/.test(before.log[0]?.page ?? '')) throw new Error(`${source.id} shows nothing in Vue, so nothing was compared`);
  return firstDifference(seen(before), seen(after));
}
