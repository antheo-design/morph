import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as t from '@babel/types';
import { asLatest } from '../../../src/form/names.js';
import { checkForm } from '../../../src/form/check.js';
import type { FormComponent, FormNode, FormStep, FormUnit } from '../../../src/form/types.js';
import { walkUnit } from '../../../src/form/walk.js';
import { NO_PAGE } from '../page.js';
import { firstDifference, type Difference } from '../side-by-side.js';
import { plainly, playForm, playSvelte, unitsOf } from './beside.js';
import { runnable, samples, unreadIn, type Source } from './samples.js';

/**
 * Whether what was read is what the file means. Svelte runs the file and React runs its form; both are pressed, typed
 * into and left in the same way, and the page and the calls that were made are compared after each action.
 */
async function compare(source: Source, change?: (unit: FormUnit) => void): Promise<{ difference: Difference | null; pages: number }> {
  const units = unitsOf(source.files);
  assert.deepEqual(unreadIn(units), []);
  for (const [file, unit] of units) assert.deepEqual(checkForm(unit), [], file);
  const sample = runnable(source, units);
  change?.(units.get(source.main)!);
  const [written, read] = [plainly(await playSvelte(sample)), plainly(await playForm(sample, units))];
  assert.ok(!written.log[0]!.page.includes('\nerror '), `the component itself does not render: ${written.log[0]!.page}`);
  return { difference: firstDifference(written, read), pages: new Set(written.log.map((l) => l.page)).size };
}

for (const s of samples()) {
  test(`${s.id} does the same from its form as in Svelte`, { skip: NO_PAGE }, async () => {
    assert.equal((await compare(s)).difference, null);
  });
}

// the comparison has to see a wrong reading: each of these is one small mistake a reader of Svelte could make
const COUNTER: Source = {
  id: 'counter',
  main: 'Main.svelte',
  props: { label: 'add', title: 'given by the parent' },
  files: {
    'Main.svelte': `<script lang="ts">
import type { Snippet } from 'svelte';
let { label, step = 2, onCount, children, ...rest }: { label: string; step?: number; onCount?: (now: number) => void; children?: Snippet; [name: string]: unknown } = $props();
let count = $state(0);
let open = $state(false);
let text = $state('a');
let tags = $state<string[]>([]);
const double = $derived(count * 2);
const add = () => { count += step; count += step; tags.push('t' + count); };
$effect(() => { onCount?.(count); });
</script>

<div {...rest}>
  <button aria-label={label} onclick={add}>{double}</button>
  <button aria-expanded={open} onclick={(e) => { e.stopPropagation(); open = !open; }}>more</button>
  {#if open}<ul>{#each tags as tag, i (tag)}<li>{i * count}{tag}</li>{/each}</ul>{:else}<p>closed</p>{/if}
  <input bind:value={text} />
  <b class:open style:color={open ? 'red' : null}>{text}</b>
  {#if children}{@render children()}{:else}{count > 4}{/if}
</div>
`,
  },
};

const only = (unit: FormUnit): FormComponent => unit.components[0]!;
const step = <K extends FormStep['kind']>(unit: FormUnit, kind: K): Extract<FormStep, { kind: K }> => only(unit).steps.find((s): s is Extract<FormStep, { kind: K }> => s.kind === kind)!;
const nodes = <K extends FormNode['kind']>(unit: FormUnit, kind: K): Extract<FormNode, { kind: K }>[] => {
  const found: Extract<FormNode, { kind: K }>[] = [];
  walkUnit(unit, { node: (n) => void (n.kind === kind && found.push(n as Extract<FormNode, { kind: K }>)) });
  return found;
};
const tag = (unit: FormUnit, name: string): Extract<FormNode, { kind: 'element' }> => nodes(unit, 'element').find((n) => n.tag === name)!;

const FAULTS: Record<string, (unit: FormUnit) => void> = {
  'a write that starts from nothing instead of the latest value': (unit) => walkUnit(unit, { enter: (n, place) => void (asLatest(n) === 'count' && place.replace(t.numericLiteral(0))) }),
  'a lost default': (unit) => void (only(unit).props.find((p) => p.name === 'step')!.fallback = null),
  'a wrong first value': (unit) => void (step(unit, 'cell').init = t.numericLiteral(1)),
  'a lost effect': (unit) => void (only(unit).steps = only(unit).steps.filter((s) => s.kind !== 'effect')),
  'an effect that runs once and never again': (unit) => void (step(unit, 'effect').deps = 'mount'),
  'a lost attribute': (unit) => void tag(unit, 'button').attrs.pop(),
  'a lost listener': (unit) => void tag(unit, 'button').events.pop(),
  'the props of the parent kept off the element': (unit) => void (tag(unit, 'div').attrs = []),
  'branches in the other order': (unit) => void nodes(unit, 'when')[0]!.branches.forEach((b, i, all) => void ([b.children, all[1]!.children] = i ? [b.children, all[1]!.children] : [all[1]!.children, b.children])),
  'a class that is always on': (unit) => void (tag(unit, 'b').attrs.find((a) => a.name === 'class')!.value = t.stringLiteral('open')),
  'a style that is lost': (unit) => void (tag(unit, 'b').attrs = tag(unit, 'b').attrs.filter((a) => a.name !== 'style')),
  'one row too few': (unit) => void (nodes(unit, 'each')[0]!.list = t.arrayExpression([])),
  'a list changed where nobody sees it': (unit) => walkUnit(unit, { enter: (n, place) => void (t.isCallExpression(n) && t.isIdentifier(n.arguments[0], { name: 'tags' }) && t.isIdentifier(n.callee, { name: '$write' }) && place.replace(t.identifier('undefined'))) }),
};

test('the component the faults are planted in does the same from its form', { skip: NO_PAGE }, async () => {
  const { difference, pages } = await compare(COUNTER);
  assert.equal(difference, null);
  assert.ok(pages > 5, `the actions have to change the page, and it was seen in only ${pages} states`);
});
for (const [what, plant] of Object.entries(FAULTS)) {
  test(`the comparison sees ${what}`, { skip: NO_PAGE }, async () => {
    const { difference } = await compare(COUNTER, plant);
    assert.notEqual(difference, null);
  });
}
