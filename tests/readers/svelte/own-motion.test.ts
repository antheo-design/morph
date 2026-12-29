import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { FormNode, FormUnit } from '../../../src/form/types.js';
import { readSvelte } from '../../../src/readers/svelte/index.js';
import { layoutHelperSource } from '../../../src/targets/svelte/motion-layout.js';
import { motionHelperSource } from '../../../src/targets/svelte/motion.js';

/** What Morph's motion helpers are told on one element are the props of one Framer Motion element, so it has to fit together. */
const HELPERS = {
  'motion-action.ts': motionHelperSource(new Set(['exit', 'skipInitial', 'enter', 'wait'])),
  'motion-layout.ts': layoutHelperSource(new Set(['layout'])),
};
const START = 'initial: { opacity: 0 }, animate: { opacity: 1 }, exit: { opacity: 0 }';

function read(view: string, more: Record<string, string> = {}, file = 'Main.svelte'): FormUnit {
  const imports = "import { motionAction, motionEnter, motionExit } from './motion-action';\nimport { motionLayout } from './motion-layout';";
  const own = Object.fromEntries(Object.entries({ 'Main.svelte': view, ...more }).map(([f, v]) => [f, `<script>\n${imports}\n${f === 'Main.svelte' ? Object.keys(more).map((m) => `import ${m.replace('.svelte', '')} from './${m}';`).join('\n') : ''}\nlet { on, off, look, close } = $props();\n</script>\n${v}`]));
  const files = new Map(Object.entries({ ...HELPERS, ...own }));
  return readSvelte({ file, code: files.get(file)!, files });
}

/** The first node of a kind, wherever it stands. */
function first(node: FormNode, kind: 'presence'): Extract<FormNode, { kind: 'presence' }> | null;
function first(node: FormNode, kind: 'element'): Extract<FormNode, { kind: 'element' }> | null;
function first(node: FormNode, kind: FormNode['kind']): FormNode | null {
  if (node.kind === kind) return node;
  const inside = node.kind === 'when' ? node.branches.flatMap((b) => b.children) : 'children' in node ? node.children : [];
  for (const n of inside) {
    const found = first(n, kind as 'element');
    if (found) return found;
  }
  return null;
}
const block = (unit: FormUnit): string[] | null => first(unit.components[0]!.view, 'presence')?.attrs.map((a) => a.name) ?? null;
const props = (unit: FormUnit): string[] => first(unit.components[0]!.view, 'element')!.motion!.props.map((p) => p.name).sort();

const FITS: Record<string, { view: string; block: string[] | null; props: string[] }> = {
  'it leaves with an animation': { view: `{#if on}<p use:motionAction={{ ${START} }} out:motionExit>a</p>{/if}`, block: [], props: ['animate', 'exit', 'initial'] },
  'its first start is held back': { view: `{#if on}<p use:motionAction={{ ${START}, skipInitial: true }} in:motionEnter out:motionExit>a</p>{/if}`, block: ['initial'], props: ['animate', 'exit', 'initial'] },
  'its first start is held back and it leaves at once': { view: '{#if on}<p use:motionAction={{ initial: { opacity: 0 }, animate: { opacity: 1 }, skipInitial: true }} in:motionEnter>a</p>{/if}', block: ['initial'], props: ['animate', 'initial'] },
  'it waits for the one before it': { view: `{#if on}<p use:motionAction={{ ${START}, waitForExit: true }} in:motionEnter out:motionExit>a</p>{/if}`, block: ['mode'], props: ['animate', 'exit', 'initial'] },
  'its transition is told twice': { view: '<p use:motionAction={{ animate: { opacity: 1 }, transition: { duration: 1 } }} use:motionLayout={{ layout: true, transition: { duration: 1 } }}>a</p>', block: null, props: ['animate', 'layout', 'transition'] },
  'its corners are told twice': { view: '<p style:border-radius="16px" use:motionLayout={{ layout: true, corrected: { borderRadius: 16 } }}>a</p>', block: null, props: ['layout'] },
};

for (const [what, { view, block: around, props: names }] of Object.entries(FITS)) {
  test(`motion helpers: ${what}`, () => {
    const unit = read(view);
    assert.deepEqual(unit.unread, []);
    assert.deepEqual(block(unit), around);
    assert.deepEqual(props(unit), names);
  });
}

test('motion helpers: a start that is held back and that nothing plays later is no start at all', () => {
  const unit = read(`<p use:motionAction={{ initial: { opacity: 0 }, animate: { opacity: 1 }, skipInitial: true }}>a</p>`);
  assert.deepEqual(unit.unread, []);
  const { motion } = first(unit.components[0]!.view, 'element')!;
  assert.deepEqual(motion!.props.filter((p) => p.name === 'initial').map((p) => p.value.type === 'BooleanLiteral' && p.value.value), [false]);
});

const SKIPS = `use:motionAction={{ ${START}, skipInitial: true }} in:motionEnter out:motionExit`;
const REPORTED: Record<string, { view: string; code: string; more?: Record<string, string> }> = {
  'in:motionEnter on an element nothing holds back': { view: `{#if on}<p use:motionAction={{ ${START} }} in:motionEnter out:motionExit>a</p>{/if}`, code: 'svelte-motion-start' },
  'an exit nothing plays': { view: `{#if on}<p use:motionAction={{ ${START} }}>a</p>{/if}`, code: 'svelte-motion-exit' },
  'an element that waits, and nothing that starts it then': { view: `{#if on}<p use:motionAction={{ ${START}, waitForExit: true }} out:motionExit>a</p>{/if}`, code: 'svelte-motion-start' },
  'held back or not, worked out while it runs': { view: `{#if on}<p use:motionAction={{ ${START}, skipInitial: off }} in:motionEnter out:motionExit>a</p>{/if}`, code: 'svelte-motion-props' },
  'one of two in a block is held back': { view: `{#if on}<p ${SKIPS}>a</p><p use:motionAction={{ ${START} }} out:motionExit>b</p>{/if}`, code: 'svelte-motion-start' },
  'one that is not held back stands in a block inside the other': { view: `{#if on}<p ${SKIPS}>a{#if off}<i use:motionAction={{ initial: { opacity: 0 }, animate: { opacity: 1 } }}>b</i>{/if}</p>{/if}`, code: 'svelte-motion-start' },
  'a component whose top is held back, in no block': { view: '<Child />', code: 'svelte-motion-start', more: { 'Child.svelte': `<p ${SKIPS}>a</p>` } },
  'two transitions': { view: '<p use:motionAction={{ animate: { opacity: 1 }, transition: { duration: 1 } }} use:motionLayout={{ layout: true, transition: { duration: 2 } }}>a</p>', code: 'svelte-motion-transition' },
  'a transition only one of two helpers has': { view: '<p use:motionAction={{ animate: { opacity: 1 }, transition: { duration: 1 } }} use:motionLayout={{ layout: true }}>a</p>', code: 'svelte-motion-transition' },
  'other corners than the style has': { view: '<p style:border-radius="16px" use:motionLayout={{ layout: true, corrected: { borderRadius: 8 } }}>a</p>', code: 'svelte-motion-corrected' },
  'corners the helper is not told of': { view: '<p style:border-radius="16px" use:motionLayout={{ layout: true }}>a</p>', code: 'svelte-motion-corrected' },
  'corners only the helper has': { view: '<p use:motionLayout={{ layout: true, corrected: { borderRadius: 8 } }}>a</p>', code: 'svelte-motion-corrected' },
  'a style nobody can look into': { view: '<p style={look} use:motionLayout={{ layout: true }}>a</p>', code: 'svelte-motion-corrected' },
};

for (const [what, { view, code, more }] of Object.entries(REPORTED)) {
  test(`motion helpers: reported: ${what}`, () => assert.deepEqual(read(view, more).unread.map((u) => u.code), [code]));
}

test('motion helpers: a component in a block is held back as the elements at its top ask', () => {
  const unit = read('{#if on}<Child />{/if}', { 'Child.svelte': `<div><p ${SKIPS}>a</p></div>` });
  assert.deepEqual(unit.unread, []);
  assert.deepEqual(block(unit), ['initial']);
  const child = read('{#if on}<Child />{/if}', { 'Child.svelte': `<div><p ${SKIPS}>a</p></div>` }, 'Child.svelte');
  assert.deepEqual(child.unread, []);
  assert.ok(child.trusted!.some((x) => x.code === 'svelte-motion-start'), 'what the component takes for granted is said');
});
