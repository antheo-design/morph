import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as t from '@babel/types';
import { asLatest } from '../../../src/form/names.js';
import type { FormComponent, FormNode, FormStep, FormUnit } from '../../../src/form/types.js';
import { walkUnit } from '../../../src/form/walk.js';
import { NO_PAGE } from '../page.js';
import { firstDifference, type Difference } from '../side-by-side.js';
import { plainly, playForm, playVue, unitsOf } from './beside.js';
import { runnable, samples, unreadIn, type Source } from './samples.js';

/**
 * Whether what was read is what the file means. Vue runs the file and React runs its form; both are pressed, typed into
 * and left in the same way, and the page and the calls that were made are compared after each action.
 */
async function compare(source: Source, change?: (unit: FormUnit) => void): Promise<{ difference: Difference | null; pages: number }> {
  const units = unitsOf(source.files);
  assert.deepEqual(unreadIn(units), []);
  const sample = runnable(source, units);
  change?.(units.get(source.main)!);
  const [written, read] = [plainly(await playVue(sample)), plainly(await playForm(sample, units))];
  assert.ok(!written.log[0]!.page.includes('\nerror '), `the component itself does not render: ${written.log[0]!.page}`);
  return { difference: firstDifference(written, read), pages: new Set(written.log.map((l) => l.page)).size };
}

for (const s of samples()) {
  test(`${s.id} does the same from its form as in Vue`, { skip: NO_PAGE }, async () => {
    assert.equal((await compare(s)).difference, null);
  });
}

// the comparison has to see a wrong reading: each of these is one small mistake a reader of Vue could make
const COUNTER: Source = {
  id: 'counter',
  main: 'Main.vue',
  props: { label: 'add', title: 'given by the parent' },
  files: {
    'Main.vue': `<script setup lang="ts">
import { computed, ref, watch } from 'vue'
const props = withDefaults(defineProps<{ label: string; step?: number }>(), { step: 2 })
const emit = defineEmits<{ count: [now: number, before: number] }>()
const count = ref(0)
const open = ref(false)
const text = ref('a')
const double = computed(() => count.value * 2)
const add = () => { count.value += props.step; count.value += props.step }
watch(count, (now, before) => emit('count', now, before))
</script>
<template>
  <div>
    <button :aria-label="label" @click="add">{{ double }}</button>
    <button :aria-expanded="open" @click.stop="open = !open">more</button>
    <ul v-if="open"><li v-for="n in 2" :key="n">{{ n * count }}</li></ul>
    <p v-else>closed</p>
    <input v-model.trim="text">
    <b v-show="open">{{ text }}</b>
    <slot>{{ count > 4 }}</slot>
  </div>
</template>`,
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
  'a lost watcher': (unit) => void (only(unit).steps = only(unit).steps.filter((s) => s.kind !== 'effect')),
  'a watcher that does not wait for the first change': (unit) => {
    const { body } = step(unit, 'effect').body;
    body.splice(body.findIndex((x) => t.isIfStatement(x)), 1);
  },
  'a state for screen readers that is left out when it is false': (unit) => {
    const attr = nodes(unit, 'element').flatMap((n) => n.attrs).find((a) => a.name === 'aria-expanded')!;
    attr.value = t.logicalExpression('||', t.identifier('open'), t.identifier('undefined'));
  },
  'a lost attribute': (unit) => void (tag(unit, 'button').attrs.pop()),
  'a lost listener': (unit) => void (tag(unit, 'button').events.pop()),
  'the attributes of the parent kept off the root': (unit) => void delete only(unit).fallthrough,
  'branches in the other order': (unit) => void nodes(unit, 'when')[0]!.branches.forEach((b, i, all) => void ([b.children, all[1]!.children] = i ? [b.children, all[1]!.children] : [all[1]!.children, b.children])),
  'v-show read as always shown': (unit) => void (tag(unit, 'b').attrs = []),
  'one row too few': (unit) => void (nodes(unit, 'each')[0]!.list = t.arrayExpression([t.numericLiteral(1)])),
  'a lost fallback of a slot': (unit) => void (nodes(unit, 'slot')[0]!.fallback = []),
  'true and false shown as React shows them': (unit) => {
    const [value] = nodes(unit, 'slot')[0]!.fallback;
    if (value?.kind === 'value' && t.isCallExpression(value.expr)) value.expr = value.expr.arguments[0] as t.Expression;
  },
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
