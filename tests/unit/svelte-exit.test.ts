/**
 * Framer's `exit` on Svelte: the motion action plays it with motion's own animate() (the same spring or tween, the same
 * length as React), an `out:` transition keeps the element in the page for exactly that long, and the action stops the
 * exit if the element goes first. Svelte plays an `out:` when the nearest block around the element goes, so the output
 * says, element by element, whether that is when React plays the exit; the action lives in one file per conversion.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compile } from '../../src/index.js';
import type { Diagnostic, EmittedFile } from '../../src/types.js';
import { assertAllCompile, tempProject } from '../helpers.js';

const HEAD = "import { useState } from 'react';\nimport { AnimatePresence, motion } from 'framer-motion';\n";

async function svelteOf(files: Record<string, string>, entry: string): Promise<{ files: EmittedFile[]; diagnostics: Diagnostic[]; file: (name: string) => string }> {
  const p = tempProject(files);
  try {
    const r = await compile(p.file(entry), { targets: ['svelte'] });
    const tr = r.targets[0];
    assert.ok(tr, 'svelte result');
    assert.ok(tr.validated, `validated: ${tr.diagnostics.map((d) => d.message).join('\n')}`);
    assertAllCompile('svelte', tr.files);
    // the strict type check (svelte-check's) has nothing to say about the output, the helper file included
    assert.deepEqual(tr.diagnostics.filter((d) => d.code === 'type-error').map((d) => d.message), []);
    const file = (name: string): string => tr.files.find((f) => f.path.endsWith(name))?.contents ?? '';
    return { files: tr.files, diagnostics: tr.diagnostics, file };
  } finally {
    p.remove();
  }
}

const exitWarnings = (d: Diagnostic[]): string[] => d.filter((x) => x.code === 'motion-exit').map((x) => x.message);

test('an exit inside an AnimatePresence child plays with motion\'s animation, kept in the page by out:', async () => {
  const src = `${HEAD}export function Panel() {
  const [open, setOpen] = useState(true);
  return (
    <div>
      <button type="button" onClick={() => setOpen(!open)}>toggle</button>
      <AnimatePresence>
        {open && (
          <motion.div key="panel" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 8 }} transition={{ type: 'spring', stiffness: 380, damping: 30 }}>
            hi
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
`;
  const out = await svelteOf({ 'Panel.tsx': src }, 'Panel.tsx');
  const panel = out.file('Panel.svelte');
  // exact (compared with React's in a browser): no warning; the exit travels with the action's props
  assert.deepEqual(exitWarnings(out.diagnostics), []);
  assert.match(panel, /use:motionAction=\{\{[^]*exit: \{\s*opacity: 0,\s*y: 8\s*\}[^]*\}\}/);
  assert.match(panel, /out:motionExit[\s>]/);
  assert.doesNotMatch(panel, /out:motionExit=/);
  assert.match(panel, /import \{ motionAction, motionExit \} from '\.\/motion-action'/);
  // a key that never changes makes no {#key} block (it would hide the exit from Svelte, which plays only the nearest block's)
  assert.doesNotMatch(panel, /\{#key/);
  assert.match(panel, /\{#if open\}/);
  // nothing of the old approximation: no eased CSS frames, no guessed duration
  const helper = out.file('motion-action.ts');
  assert.doesNotMatch(helper, /css:|0\.3\) \* 1000|translate\(/);
  // the exit: motion's animate() over the exit's values and transition, Svelte told its exact length (delay included)
  assert.match(helper, /leaving = exit \? animate\(node, exit\.values, exit\.transition\) : undefined;/);
  assert.match(helper, /return leaving\?\.iterationDuration \?\? 0;/);
  assert.match(helper, /duration: \(presence\?\.leave\(\) \?\? 0\) \* 1000/);
  // asked for each time the element leaves (a function), so a second exit plays again
  assert.match(helper, /export function motionExit\(node: HTMLElement \| SVGElement\) \{\s*(\/\/[^\n]*\s*)?return \(\) => \{/);
  // torn down with the element: an exit still playing when the component goes stops
  assert.match(helper, /destroy\(\) \{\s*(\/\/[^\n]*\s*)?leaving\?\.stop\(\);/);
  // this conversion has no gesture and no motion value: the action has no listeners to stop
  assert.doesNotMatch(helper, /const stops|hover\(|press\(|inView\(|styleEffect/);
  // coming back before the exit ends: the exit stops and its values return to `animate`
  assert.match(helper, /if \(progress === 1 && !\('inert' in node && node\.inert\)\) presence\?\.stay\(\);/);
  assert.match(helper, /stay\(\) \{[^]*leaving\?\.stop\(\);[^]*animate\(\s*node,\s*resting\(/);
  // nothing reactive: no rune, no store
  assert.doesNotMatch(helper, /\$state|\$derived|writable\(/);
});

test('a child component whose root leaves an AnimatePresence row is exact too', async () => {
  const src = `${HEAD}function Item({ label, onClose }: { label: string; onClose: () => void }) {
  return (
    <motion.li initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0, x: 40, transition: { duration: 0.15 } }} onClick={onClose}>
      {label}
    </motion.li>
  );
}
export function List() {
  const [items, setItems] = useState(['a', 'b']);
  return (
    <ol>
      <AnimatePresence initial={false}>
        {items.map((id) => (
          <Item key={id} label={id} onClose={() => setItems(items.filter((i) => i !== id))} />
        ))}
      </AnimatePresence>
    </ol>
  );
}
`;
  const out = await svelteOf({ 'List.tsx': src }, 'List.tsx');
  assert.deepEqual(exitWarnings(out.diagnostics), []);
  // initial={false}: exact (svelte-presence-initial.test.ts): the rows start at `animate`, a row added later enters
  assert.deepEqual(out.diagnostics.filter((d) => d.code === 'presence-initial'), []);
  assert.match(out.files.map((f) => f.contents).join('\n'), /in:motionEnter\s+out:motionExit[\s>]/);
});

test('where Svelte cannot play the exit when React does, the output says so', async () => {
  // mode="wait": React holds the entering element back until the exit ends; the action finds the leaving elements among
  // its siblings, so beside other content in its parent it cannot (exact otherwise: svelte-presence-initial.test.ts)
  const wait = `${HEAD}export function Swap() {
  const [on, setOn] = useState(false);
  return (
    <button type="button" onClick={() => setOn(!on)}>
      <AnimatePresence mode="wait">
        <motion.span key={on ? 'on' : 'off'} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>{on ? 'on' : 'off'}</motion.span>
      </AnimatePresence>
      <b>!</b>
    </button>
  );
}
`;
  const swap = await svelteOf({ 'Swap.tsx': wait }, 'Swap.tsx');
  const [waitWarning] = exitWarnings(swap.diagnostics);
  assert.match(waitWarning ?? '', /mode="wait" holds the entering element back until the exit ends; Svelte shows it while the exit plays, since that AnimatePresence shares its parent element/);
  assert.doesNotMatch(swap.file('Swap.svelte'), /waitForExit/);
  assert.match(swap.file('Swap.svelte'), /\{#key on \? 'on' : 'off'\}/);
  assert.match(swap.file('Swap.svelte'), /out:motionExit/);

  // a condition inside the AnimatePresence child: Svelte would play the exit when that condition changes, which React
  // never does, and never when the child leaves: no out:, and the warning says why
  const nested = `${HEAD}export function Nested({ show }: { show: boolean }) {
  const [open, setOpen] = useState(true);
  return (
    <AnimatePresence>
      {open && (
        <div key="box" onClick={() => setOpen(false)}>
          {show && <motion.p initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>hi</motion.p>}
        </div>
      )}
    </AnimatePresence>
  );
}
`;
  const inner = await svelteOf({ 'Nested.tsx': nested }, 'Nested.tsx');
  assert.match(exitWarnings(inner.diagnostics)[0] ?? '', /is not played: a condition, list or key inside the AnimatePresence child holds it/);
  assert.doesNotMatch(inner.file('Nested.svelte'), /out:motionExit|exit:/);

  // an exported component's root: Svelte plays it wherever a parent removes the component
  const exported = `${HEAD}export function Toast({ text }: { text: string }) {
  return <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>{text}</motion.div>;
}
`;
  const toast = await svelteOf({ 'Toast.tsx': exported }, 'Toast.tsx');
  assert.match(exitWarnings(toast.diagnostics)[0] ?? '', /Toast is exported: Svelte plays the exit wherever a parent removes Toast, React only where an AnimatePresence child leaves/);
  assert.match(toast.file('Toast.svelte'), /out:motionExit/);
});

test('an exit no AnimatePresence child holds is not emitted, and the helper file has no exit then', async () => {
  // React plays it only if an app removes Plain inside an AnimatePresence of its own, when Svelte cannot: said, not emitted
  const src = `${HEAD}export function Plain() {
  const [open, setOpen] = useState(true);
  return <div>{open && <motion.p initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={() => setOpen(false)}>hi</motion.p>}</div>;
}
`;
  const out = await svelteOf({ 'Plain.tsx': src }, 'Plain.tsx');
  assert.match(exitWarnings(out.diagnostics)[0] ?? '', /is not played: a condition, list or key inside Plain holds it, [^]*never when Plain itself leaves an AnimatePresence/);
  assert.doesNotMatch(out.file('Plain.svelte'), /out:motionExit|exit:/);
  // directly under AnimatePresence with no condition, row or key, React never plays it either: nothing to say
  const still = `${HEAD}export function Always() {
  return <AnimatePresence><motion.p key="same" animate={{ opacity: 1 }} exit={{ opacity: 0 }}>hi</motion.p></AnimatePresence>;
}
`;
  const always = await svelteOf({ 'Always.tsx': still }, 'Always.tsx');
  assert.deepEqual(exitWarnings(always.diagnostics), []);
  assert.doesNotMatch(always.file('Always.svelte'), /out:motionExit|exit:/);
  const helper = out.file('motion-action.ts');
  assert.match(helper, /export function motionAction\(/);
  assert.doesNotMatch(helper, /motionExit|presences|leaving|exit\?:|AnimationPlaybackControls/);
});

test('the motion action is one file per conversion, and only a conversion that animates has it', async () => {
  const card = `${HEAD}export function Card({ label }: { label: string }) {
  return <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }}>{label}</motion.div>;
}
`;
  const page = `import { motion } from 'framer-motion';\nimport { Card } from './ui/Card';\nexport function Page() {\n  return <section><motion.h1 whileHover={{ scale: 1.1 }}>title</motion.h1><Card label="a" /></section>;\n}\n`;
  const out = await svelteOf({ 'ui/Card.tsx': card, 'Page.tsx': page }, 'Page.tsx');
  const helpers = out.files.filter((f) => /motion-action/.test(f.path));
  assert.deepEqual(helpers.map((f) => f.path), ['motion-action.ts']);
  assert.match(out.file('Page.svelte'), /import \{ motionAction \} from '\.\/motion-action'/);
  assert.match(out.file('Card.svelte'), /import \{ motionAction \} from '\.\.\/motion-action'/);
  for (const f of out.files) if (f.path.endsWith('.svelte')) assert.doesNotMatch(f.contents, /function motionAction|MOTION_DEFAULTS/, f.path);
  // the action holds what this conversion's elements use: hover here, and no other gesture, motion value or exit
  const action = out.file('motion-action.ts');
  assert.match(action, /import \{ animate, hover \} from 'motion';/);
  assert.match(action, /whileHover\?:/);
  assert.doesNotMatch(action, /whileTap|whileFocus|whileInView|styleEffect|press\(|motionExit|exit\?:/);

  const still = await svelteOf({ 'Still.tsx': 'export function Still() {\n  return <p>still</p>;\n}\n' }, 'Still.tsx');
  assert.deepEqual(still.files.filter((f) => /motion-action/.test(f.path)), []);

  // a file of the source already named like the helper keeps its name; the helper takes another
  const named = await svelteOf({ 'motion-action.ts': 'export const speed = 2;\n', 'Fast.tsx': `import { motion } from 'framer-motion';\nimport { speed } from './motion-action';\nexport function Fast() {\n  return <motion.p animate={{ scale: speed }}>x</motion.p>;\n}\n` }, 'Fast.tsx');
  assert.match(named.file('motion-action.ts'), /export const speed = 2;/);
  assert.match(named.file('motion-action2.ts'), /export function motionAction\(/);
  assert.match(named.file('Fast.svelte'), /import \{ motionAction \} from '\.\/motion-action2'/);
});
