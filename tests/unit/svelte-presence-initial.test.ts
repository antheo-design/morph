/**
 * AnimatePresence `initial={false}` on Svelte: the children present when AnimatePresence first renders start at their
 * `animate` values, and a child added later plays its initial animation. The action starts such an element at `animate`
 * (`skipInitial`); for a child whose nearest block is the AnimatePresence child, a local `in:motionEnter` plays the
 * initial animation, since Svelte plays a local `in:` only when that block is created after the block around it rendered.
 * What Svelte cannot time that way is said, element by element.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compile } from '../../src/index.js';
import type { Diagnostic, EmittedFile } from '../../src/types.js';
import { assertAllCompile, tempProject } from '../helpers.js';

const HEAD = "import { useState } from 'react';\nimport { AnimatePresence, motion } from 'framer-motion';\n";

async function svelteOf(files: Record<string, string>, entry: string): Promise<{ diagnostics: Diagnostic[]; file: (name: string) => string; files: EmittedFile[] }> {
  const p = tempProject(files);
  try {
    const r = await compile(p.file(entry), { targets: ['svelte'] });
    const tr = r.targets[0];
    assert.ok(tr?.validated, `validated: ${tr?.diagnostics.map((d) => d.message).join('\n')}`);
    assertAllCompile('svelte', tr.files);
    assert.deepEqual(tr.diagnostics.filter((d) => d.code === 'type-error').map((d) => d.message), []);
    return { diagnostics: tr.diagnostics, files: tr.files, file: (name) => tr.files.find((f) => f.path.endsWith(name))?.contents ?? '' };
  } finally {
    p.remove();
  }
}

const presenceWarnings = (d: Diagnostic[]): string[] => d.filter((x) => x.code === 'presence-initial').map((x) => x.message);

test('a child that comes and goes starts at animate and enters through in:motionEnter', async () => {
  const src = `${HEAD}export function Panel() {
  const [open, setOpen] = useState(true);
  return (
    <div>
      <button type="button" onClick={() => setOpen(!open)}>toggle</button>
      <AnimatePresence initial={false}>
        {open && (
          <motion.div key="panel" initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }}>
            hi
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
`;
  const out = await svelteOf({ 'Panel.tsx': src }, 'Panel.tsx');
  assert.deepEqual(presenceWarnings(out.diagnostics), []);
  const panel = out.file('Panel.svelte');
  assert.match(panel, /use:motionAction=\{\{[^]*skipInitial: true[^]*\}\}/);
  // in: before out:, so an element that comes back while it leaves is seen leaving by the enter
  assert.match(panel, /in:motionEnter\s+out:motionExit[\s>]/);
  assert.match(panel, /import \{ motionAction, motionEnter, motionExit \} from '\.\/motion-action'/);
  const helper = out.file('motion-action.ts');
  assert.match(helper, /const held = props\.initial === false \|\| props\.skipInitial;/);
  assert.match(helper, /if \(!held\) run\(props\.animate, props\.onAnimationComplete\);/);
  // the enter: from `initial`, to `animate`, with motion; skipped while the element is still leaving
  assert.match(helper, /enter\(\) \{\s*(\/\/[^\n]*\s*)?if \(leaving\) return;\s*const from = resolve\(props\.initial\);/);
  // asked for as a function: Svelte calls it after the exits that started in the same update have begun
  assert.match(helper, /export function motionEnter\(node: HTMLElement \| SVGElement\) \{\s*(\/\/[^\n]*\s*)?return \(\) => \{\s*presences\.get\(node\)\?\.enter\(\);\s*return \{ duration: 0 \};/);
  assert.doesNotMatch(helper, /\$state|\$derived|waitForExit|exiting/);
});

test('mode="wait" where AnimatePresence is all its parent holds: the entering element waits for the exits beside it', async () => {
  const src = `${HEAD}export function Swap() {
  const [on, setOn] = useState(false);
  return (
    <button type="button" onClick={() => setOn(!on)}>
      <AnimatePresence mode="wait" initial={false}>
        <motion.span key={on ? 'on' : 'off'} initial={{ opacity: 0, scale: 0.6 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.6 }}>{on ? 'on' : 'off'}</motion.span>
      </AnimatePresence>
    </button>
  );
}
`;
  const out = await svelteOf({ 'Swap.tsx': src }, 'Swap.tsx');
  assert.deepEqual(out.diagnostics.filter((d) => d.severity !== 'info').map((d) => d.message), []);
  const swap = out.file('Swap.svelte');
  assert.match(swap, /skipInitial: true,\s*waitForExit: true/);
  assert.match(swap, /in:motionEnter\s+out:motionExit/);
  const helper = out.file('motion-action.ts');
  // the leaving siblings' exits, through the presence map; hidden (no room) until they end, then the enter plays
  assert.match(helper, /Array\.from\(node\.parentElement\?\.children \?\? \[\]\)\.flatMap\(\(el\) => presences\.get\(el\)\?\.exiting\(\) \?\? \[\]\)/);
  assert.match(helper, /node\.style\.display = 'none';\s*void Promise\.all\(exits\)\.then\(\(\) => \{\s*if \(!node\.isConnected\) return;\s*node\.style\.display = display;\s*play\(\);/);
  assert.match(helper, /exiting\(\) \{\s*return leaving\?\.finished;/);
});

test('a child that never leaves only starts at animate; no enter is written', async () => {
  const src = `${HEAD}export function Badge() {
  return (
    <AnimatePresence initial={false}>
      <motion.span initial={{ scale: 0 }} animate={{ scale: 1 }}>new</motion.span>
    </AnimatePresence>
  );
}
`;
  const out = await svelteOf({ 'Badge.tsx': src }, 'Badge.tsx');
  assert.deepEqual(presenceWarnings(out.diagnostics), []);
  assert.match(out.file('Badge.svelte'), /skipInitial: true/);
  assert.doesNotMatch(out.file('Badge.svelte'), /in:motionEnter/);
  const helper = out.file('motion-action.ts');
  assert.match(helper, /skipInitial\?: boolean;/);
  // no dead helper: no enter, no presence map, no exit
  assert.doesNotMatch(helper, /motionEnter|presences|enter\(\)|motionExit/);
});

test('a motion element in a block of its own inside the child, or in another file, is said', async () => {
  const src = `${HEAD}import { Row } from './Row';
export function Panel({ more }: { more: boolean }) {
  const [open, setOpen] = useState(true);
  return (
    <div onClick={() => setOpen(!open)}>
      <AnimatePresence initial={false}>
        {open && (
          <div key="panel">
            {more && <motion.p initial={{ opacity: 0 }} animate={{ opacity: 1 }}>more</motion.p>}
          </div>
        )}
        {open && <Row key="row" />}
      </AnimatePresence>
    </div>
  );
}
`;
  const row = `import { motion } from 'framer-motion';\nexport function Row() {\n  return <motion.p initial={{ x: -8 }} animate={{ x: 0 }}>row</motion.p>;\n}\n`;
  const out = await svelteOf({ 'Panel.tsx': src, 'Row.tsx': row }, 'Panel.tsx');
  const warnings = presenceWarnings(out.diagnostics);
  assert.ok(warnings.some((w) => /<motion\.p> under AnimatePresence initial=\{false\} does not play when React plays it: a condition, list or key inside the AnimatePresence child holds it/.test(w)), warnings.join('\n'));
  assert.ok(warnings.some((w) => /<Row> is declared in another file/.test(w)), warnings.join('\n'));
  // the element Svelte cannot time is left as it was: no skipInitial, no enter
  assert.doesNotMatch(out.file('Panel.svelte'), /skipInitial|in:motionEnter/);
});

test('without initial={false} nothing of this is written', async () => {
  const src = `${HEAD}export function Panel() {
  const [open, setOpen] = useState(false);
  return (
    <div onClick={() => setOpen(!open)}>
      <AnimatePresence>{open && <motion.div key="p" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>hi</motion.div>}</AnimatePresence>
    </div>
  );
}
`;
  const out = await svelteOf({ 'Panel.tsx': src }, 'Panel.tsx');
  assert.deepEqual(presenceWarnings(out.diagnostics), []);
  assert.doesNotMatch(out.files.map((f) => f.contents).join('\n'), /skipInitial|motionEnter|const held/);
});
