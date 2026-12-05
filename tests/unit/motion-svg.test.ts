import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { compile } from '../../src/index.js';
import { typecheckWeb } from '../../src/typecheck/index.js';
import type { TargetResult } from '../../src/types.js';
import { FIXTURES, assertAllCompile, tempProject } from '../helpers.js';

/**
 * Framer transforms a shape inside an <svg> about its own centre (transform-box: fill-box, transform-origin: 50% 50%,
 * buildSVGAttrs in motion-dom); the motion package's animate() does not, so the Svelte action sets them on such a shape
 * once it animates a transform. The code is in the action only when the conversion has an SVG motion element.
 */

async function svelteOf(file: string): Promise<TargetResult> {
  const r = await compile(file, { targets: ['svelte'] });
  const svelte = r.targets.find((t) => t.target === 'svelte');
  assert.ok(svelte, 'a Svelte result');
  assert.ok(svelte.validated, 'the Svelte output validates');
  assertAllCompile('svelte', svelte.files);
  const problems = await typecheckWeb(svelte.files, 'svelte');
  assert.deepEqual(problems.map((p) => `${p.path}:${p.line ?? '?'} ${p.message}`), [], 'Svelte type check');
  return svelte;
}

const actionOf = (r: TargetResult): string => r.files.find((f) => f.path === 'motion-action.ts')?.contents ?? '';

test('Svelte motion action: an SVG shape animates about its own centre, as Framer animates it', async () => {
  const action = actionOf(await svelteOf(join(FIXTURES, 'SvgDots.tsx')));
  assert.match(action, /const TRANSFORM_KEYS = new Set\(\[/);
  // a shape, not the root <svg>, and only when the values hold a transform; what the element sets itself stays
  assert.match(action, /const shape = node instanceof SVGElement && !\(node instanceof SVGSVGElement\);/);
  assert.match(action, /if \(shape && Object\.keys\(values\)\.some\(\(key\) => TRANSFORM_KEYS\.has\(key\)\)\) \{/);
  assert.match(action, /node\.style\.transformBox \|\|= 'fill-box';/);
  assert.match(action, /node\.style\.transformOrigin \|\|= '50% 50%';/);
  // every animation of the action goes through it: the first values and the animation to `animate`
  assert.match(action, /animate\(node, centred\(start\.values\), \{ duration: 0 \}\)/);
  assert.match(action, /animate\(node, centred\(next\.values\), next\.transition\)/);
  assert.doesNotMatch(action, /animate\(node, (start|next)\.values/);
});

test('Svelte motion action: the exit, the held-back enter and motion values of an SVG shape are centred too', async () => {
  const p = tempProject({
    'Pulse.tsx': `import { useState } from 'react';
import { AnimatePresence, motion, useMotionValue } from 'motion/react';

export function Pulse() {
  const [on, setOn] = useState(true);
  const scale = useMotionValue(1);
  return (
    <div>
      <button type="button" onClick={() => setOn(!on)}>Toggle</button>
      <svg width={40} height={40}>
        <AnimatePresence initial={false}>
          {on && <motion.circle key="dot" cx={20} cy={20} r={6} style={{ scale }} initial={{ scale: 0 }} animate={{ scale: 1 }} exit={{ scale: 0 }} whileHover={{ scale: 1.5 }} />}
        </AnimatePresence>
      </svg>
    </div>
  );
}
`,
  });
  try {
    const action = actionOf(await svelteOf(p.file('Pulse.tsx')));
    assert.match(action, /animate\(node, centred\(exit\.values\), exit\.transition\)/);
    assert.match(action, /animate\(node, centred\(from\.values\), \{ duration: 0 \}\)/);
    assert.match(action, /styleEffect\(node, centred\(props\.values\)\)/);
    assert.doesNotMatch(action, /animate\(node, (start|next|from|exit)\.values/);
  } finally {
    p.remove();
  }
});

test('Svelte motion action: a conversion with no SVG motion element has no SVG code', async () => {
  const action = actionOf(await svelteOf(join(FIXTURES, 'SpringCard.tsx')));
  assert.match(action, /export function motionAction\(/);
  // (the action's node is typed `HTMLElement | SVGElement` either way)
  assert.doesNotMatch(action, /centred|TRANSFORM_KEYS|SVGSVGElement|<svg>|transformBox|transformOrigin|fill-box/);
  assert.match(action, /animate\(node, next\.values, next\.transition\)/);
});
