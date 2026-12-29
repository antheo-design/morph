import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { compile } from '../../src/index.js';
import { FIXTURES, assertAllCompile, tempProject } from '../helpers.js';

test('Framer Motion → motion-v (Vue), the motion action (Svelte), Reanimated (React Native)', async () => {
  const r = await compile(join(FIXTURES, 'SpringCard.tsx'));
  const byTarget = Object.fromEntries(r.targets.map((t) => [t.target, t]));
  const vue = byTarget['vue']?.files.find((f) => f.path.endsWith('SpringCard.vue'))?.contents ?? '';
  assert.match(vue, /import \{ motion \} from 'motion-v'/);
  assert.match(vue, /<motion\.div/);
  assert.match(vue, /:initial="\{/);
  assert.match(vue, /:whileHover="\{/);
  assert.match(vue, /:whilePress="\{/);
  assert.doesNotMatch(vue, /whileTap/);
  const svelte = byTarget['svelte']?.files.find((f) => f.path.endsWith('SpringCard.svelte'))?.contents ?? '';
  // the action is a file of the conversion, imported; the component holds only its use
  assert.match(svelte, /import \{ motionAction \} from '(\.\.\/)*(\.\/)?motion-action'/);
  assert.doesNotMatch(svelte, /function motionAction\(/);
  assert.match(svelte, /use:motionAction=\{/);
  assert.match(svelte, /whileTap:/);
  const action = byTarget['svelte']?.files.find((f) => f.path === 'motion-action.ts')?.contents ?? '';
  assert.match(action, /from 'motion'/);
  assert.match(action, /export function motionAction\(/);
  // no exit in this conversion: the file has no exit transition either
  assert.doesNotMatch(action, /motionExit|presences|exit\?:/);
  const rn = byTarget['react-native']?.files.find((f) => f.path.endsWith('SpringCard.tsx'))?.contents ?? '';
  assert.match(rn, /import \{ MotionView \} from '\.\.\/morph-native\/motion-elements'/);
  assert.match(rn, /<MotionView[^]*initial=\{[^]*whileTap=\{/);
  assert.match(byTarget['react-native']?.files.find((f) => f.path.endsWith('morph-native/motion-element.tsx'))?.contents ?? '', /from 'react-native-reanimated'/);
  for (const t of r.targets) {
    // React Native output is held to what a phone runs (tests/unit/native-check-*): with an error it is not validated
    assert.equal(t.validated, t.target !== 'react-native' || !t.diagnostics.some((d) => d.severity === 'error'), t.target);
    assertAllCompile(t.target, t.files);
  }
});

test('motion hooks map to motion-v in Vue and the motion package in Svelte', async () => {
  const p = tempProject({
    'Follow.tsx': "import { motion, useMotionValue, useSpring } from 'framer-motion';\nexport function Follow() { const x = useMotionValue(0); const sx = useSpring(x, { stiffness: 200 }); return <motion.div style={{ x: sx }} onPointerMove={(e) => x.set(e.clientX)} className=\"h-8 w-8 bg-black\" />; }\n",
  });
  try {
    const r = await compile(p.file('Follow.tsx'), { targets: ['vue', 'svelte'] });
    const vue = r.targets[0]?.files.find((f) => f.path.endsWith('Follow.vue'))?.contents ?? '';
    assert.match(vue, /import \{ motion, useMotionValue, useSpring \} from 'motion-v'/);
    const svelte = r.targets[1]?.files.find((f) => f.path.endsWith('Follow.svelte'))?.contents ?? '';
    assert.match(svelte, /motionValue\(0\)/);
    assert.match(svelte, /springValue\(x,/);
    assert.match(svelte, /values: \{/);
    for (const t of r.targets) assertAllCompile(t.target, t.files);
  } finally {
    p.remove();
  }
});

test('a shared layout and a drag are played by Svelte and by React Native', async () => {
  const p = tempProject({ 'Shared.tsx': "import { motion } from 'framer-motion';\nexport function Shared({ id }: { id: string }) { return <motion.div layoutId={id} drag className=\"h-4 w-4\" />; }\n" });
  try {
    const r = await compile(p.file('Shared.tsx'), { targets: ['svelte', 'react-native'] });
    const native = r.targets.find((x) => x.target === 'react-native');
    // what the app has to bring for any drag
    assert.deepEqual(native?.diagnostics.filter((d) => d.severity !== 'info').map((d) => d.code), ['native-root']);
    assert.match(native?.files.find((f) => f.path === 'Shared.tsx')?.contents ?? '', /drag: DragSurface,[^]*layout: useLayoutMoves,[^]* layoutId=\{id\} drag/);
    // Svelte plays layoutId and drag since v0.2 M2 (motion-layout.ts)
    const svelte = r.targets.find((x) => x.target === 'svelte');
    assert.equal(svelte?.status, 'clean', JSON.stringify(svelte?.diagnostics));
    assert.match(svelte?.files.find((f) => f.path.endsWith('.svelte'))?.contents ?? '', /use:motionLayout=[^]*use:motionDrag=/);
  } finally {
    p.remove();
  }
});
