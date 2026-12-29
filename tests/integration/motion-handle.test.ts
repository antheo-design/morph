import assert from 'node:assert/strict';
import { it } from 'node:test';
import { compileFile } from '../../src/pipeline.js';
import { tempProject } from '../helpers.js';
import { NO_PAGE } from '../readers/page.js';
import { load, play, type Run } from '../readers/side-by-side.js';
import { playVue } from '../readers/vue/beside.js';

const CODE = `import { forwardRef, useRef } from 'react';
import { motion } from 'framer-motion';
const Soft = forwardRef<HTMLButtonElement, { label: string }>(({ label }, ref) => <motion.button ref={ref} type="button">{label}</motion.button>);
export default function T() {
  const soft = useRef<HTMLButtonElement>(null);
  return <div><i>x</i><Soft ref={soft} label="soft" /><button onClick={() => soft.current?.focus()}>to soft</button></div>;
}
`;

/** What a parent gets of a motion element is the element: in Vue its template ref is the component of motion-v, which has no focus(). */
it('a parent focuses the motion element of its child, in Vue as in React', { skip: NO_PAGE }, async () => {
  const project = tempProject({ 'T.tsx': CODE });
  let files: Record<string, string>;
  try {
    const { targets } = await compileFile(project.file('T.tsx'), { root: project.dir, targets: ['vue'], typecheck: false });
    assert.deepEqual(targets[0]!.diagnostics.filter((d) => d.severity !== 'info'), []);
    files = Object.fromEntries(targets[0]!.files.map((f) => [f.path, f.contents]));
  } finally {
    project.remove();
  }
  const focused = (run: Run): string[] => run.log.map((x) => `${x.did}: ${/^focus .*$/m.exec(x.page)?.[0] ?? 'nowhere'}`);
  const inReact = focused(await play((await load(CODE, 'T.tsx', null)).default, {}, 12));
  const places = new Set(inReact.map((x) => x.slice(x.indexOf(': '))));
  assert.ok(inReact.some((x) => x.startsWith('press button 1: focus ')) && places.size < inReact.length, inReact.join('\n'));
  assert.deepEqual(focused(await playVue({ files, main: 'T.vue', props: {}, actions: 12 })), inReact, Object.values(files).join('\n'));
  // the same file with the component of motion-v in the ref does not get there
  const component = { ...files, 'TSoft.vue': (files['TSoft.vue'] ?? '').replace(':ref="setEl"', 'ref="el"') };
  assert.notEqual(component['TSoft.vue'], files['TSoft.vue'] ?? '', Object.keys(files).join());
  await assert.rejects(playVue({ files: component, main: 'T.vue', props: {}, actions: 12 }), /focus is not a function/);
});
