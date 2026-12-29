import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as parser from '@babel/parser';
import * as t from '@babel/types';
import type { ProofReport } from '../../src/form/proof-types.js';
import type { FormUnit } from '../../src/form/types.js';
import { changed } from '../../src/proof/change.js';
import { type FaultKind, FAULTS, faultsOf } from '../../src/proof/faults.js';
import { prove } from '../../src/proof/index.js';
import { noticed } from './checked.js';
import { unit } from './forms.js';
import { CannotPlay } from './player/code.js';
import { SAMPLES } from './samples.js';
import { told } from './told.js';

/**
 * The faults of the samples that nobody can notice, each with the reason. Everything else must not be called proved.
 * A line that no longer applies fails the test too, so the list can only say what is true.
 */
const UNNOTICED: { of: string; side: 'react' | 'output'; kind: FaultKind; what: RegExp; because: string }[] = [
  ...(['react', 'output'] as const).flatMap((side) => [
    { of: 'Menu', side, kind: 'statements-swapped' as const, what: /^\$write\(open, false\) and trigger/, because: 'both frameworks show the new state after the whole handler, and nothing here listens to focus' },
    { of: 'Menu', side, kind: 'statements-swapped' as const, what: /^e\.preventDefault\(\) and \$write\(active/, because: 'what the browser does by itself comes after the whole handler, and so does the new state' },
    { of: 'Search', side, kind: 'statements-swapped' as const, what: /and clearTimeout\(timer\)$/, because: 'no code runs between marking the answer as old and stopping the timer' },
  ]),
  ...['Menu', 'Stepper', 'Panel'].flatMap((of) => [
    { of, side: 'react' as const, kind: 'part-left-out' as const, what: /^value$/, because: 'it is the false of `test && markup`, which React does not show' },
    { of, side: 'react' as const, kind: 'branch-left-out' as const, what: /^otherwise$/, because: 'it holds the false of `test && markup`, which React does not show' },
  ]),
  ...['Panel', 'Note'].map((of) => ({ of, side: 'react' as const, kind: 'effect-after-the-paint' as const, what: /^effect$/, because: 'an output that runs an effect earlier than React needs to is allowed (effect-may-run-before-paint)' })),
  ...(['react', 'output'] as const).map((side) => ({ of: 'Notice', side, kind: 'default-left-out' as const, what: /^tone$/, because: '`tone` is only ever compared with "error", which neither the default nor a missing value is' })),
  { of: 'Badge', side: 'react', kind: 'default-left-out', what: /^muted$/, because: 'the only place that shows the private Badge always gives `muted`' },
  { of: 'Badge', side: 'react', kind: 'default-changed', what: /^muted$/, because: 'the only place that shows the private Badge always gives `muted`' },
];

const isProved = (all: readonly ProofReport[]): boolean => all.every((r) => r.verdict === 'proved');
const kinds = Object.keys(FAULTS) as FaultKind[];
const planted = new Map<FaultKind, number>();
/** Of the faults the engine calls a difference: those somebody noticed when both sides were played, and all of them. */
const seen = { noticed: 0, all: 0 };

/** Whether playing both sides shows a difference; `null` when the player cannot run the fault. */
async function played(react: FormUnit, output: FormUnit): Promise<boolean | null> {
  try {
    return !!(await noticed([react], [output], output.components.at(-1)!.name, 5));
  } catch (e) {
    if (e instanceof CannotPlay) return null;
    throw e;
  }
}

for (const s of SAMPLES) {
  const [react, output] = [unit('react', s.react), unit(s.source, s.output)];

  test(`faults: ${s.name} is proved before a fault is planted`, () => {
    for (const r of prove([react], [output])) assert.equal(r.verdict, 'proved', told(r));
  });

  for (const side of ['output', 'react'] as const) {
    const from: FormUnit = side === 'react' ? react : output;
    const component = from.components[0]!.name;
    test(`faults: ${s.name} is not proved with a fault in the ${side === 'react' ? 'React file' : 'output'}`, async () => {
      const expected = UNNOTICED.filter((u) => u.of === component && u.side === side);
      const met = new Set<object>();
      const survived: string[] = [];
      for (const f of faultsOf(from)) {
        planted.set(f.kind, (planted.get(f.kind) ?? 0) + 1);
        const [x, y] = side === 'react' ? [f.unit, output] : [react, f.unit];
        const reports = prove([x], [y]);
        const shown = await played(x, y);
        // a checker that breaks on a fault says "open" too, which would hide that it never looked
        for (const o of reports.flatMap((r) => r.obligations)) assert.doesNotMatch(o.reason ?? '', /the checker itself failed/, `${f.kind} at ${f.what}`);
        if (reports.some((r) => r.verdict === 'differs')) {
          seen.all++;
          if (shown) seen.noticed++;
        }
        if (!isProved(reports)) continue;
        assert.notEqual(shown, true, `${f.kind} at ${f.what} is called proved, and somebody who uses both notices it`);
        const known = expected.find((u) => u.kind === f.kind && u.what.test(f.what));
        if (known) met.add(known);
        else survived.push(`${f.kind} (line ${f.at?.line ?? '?'}): ${f.what}`);
      }
      assert.deepEqual(survived, [], 'the output with one of these faults is called the same as the React file');
      assert.deepEqual(expected.filter((u) => !met.has(u)).map((u) => `${u.kind}: ${u.what}`), [], 'these are listed as faults nobody notices, and are noticed');
    });
  }
}

test('faults: code the checker cannot follow is never called the same, in whatever function it stands', () => {
  const odd = (parser.parse('(() => { arguments[0] })') as t.File).program.body[0] as t.ExpressionStatement;
  const statement = ((odd.expression as t.ArrowFunctionExpression).body as t.BlockStatement).body[0]!;
  let count = 0;
  for (const s of SAMPLES) {
    const [react, output] = [unit('react', s.react), unit(s.source, s.output)];
    for (const step of [...output.components, ...output.hooks].flatMap((c) => c.steps)) {
      const body = step.kind === 'function' ? step.node.body : step.kind === 'effect' ? step.body : null;
      if (!body || !t.isBlockStatement(body)) continue;
      const unread = changed(output, { target: body, put: [{ ...body, body: [statement, ...body.body] }] })!;
      const reports = prove([react], [unread]);
      assert.ok(!isProved(reports), `${s.name}, ${step.kind === 'function' ? step.name : 'an effect'}:\n${reports.map(told).join('\n')}`);
      count++;
    }
  }
  assert.ok(count >= 12, `${count} functions and effects`);
});

test('faults: most of what the engine calls a difference is noticed when both sides are played', () => {
  // the rest needs a moment the few plays did not hit, or is state nobody shows; docs/proof.md says what `differs` means
  assert.ok(seen.noticed > seen.all * 0.85, `${seen.noticed} of ${seen.all}`);
  assert.ok(seen.all > 1500, `${seen.all}`);
});

test('faults: every kind is planted somewhere, and there are kinds for each part of a component', () => {
  assert.deepEqual(kinds.filter((k) => !planted.get(k)), []);
  const about = (a: string): number => kinds.filter((k) => FAULTS[k].about === a).length;
  for (const a of ['state', 'handlers', 'effects', 'view', 'props']) assert.ok(about(a) >= 3, `${about(a)} kinds about ${a}`);
  assert.ok(kinds.length >= 25);
});

test('faults: a fault changes one place and leaves the form it is planted in alone', () => {
  const s = SAMPLES[0]!;
  const from = unit(s.source, s.output);
  const before = JSON.stringify(from);
  const all = [...faultsOf(from, ['write-left-out', 'class-left-out', 'event-left-out'])];
  assert.deepEqual(all.map((f) => `${f.kind}: ${f.what}`), ['write-left-out: $write(inner, next)', 'class-left-out: thumb', 'class-left-out: rounded', 'event-left-out: click']);
  assert.equal(JSON.stringify(from), before);
  for (const f of all) assert.notEqual(JSON.stringify(f.unit), before);
  // what the fault does not touch is shared, not copied
  assert.equal(all[0]!.unit.components[0]!.view, from.components[0]!.view);
  assert.equal(all[0]!.at?.line, 9);
});
