import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { ProofReport } from '../../src/form/proof-types.js';
import { prove as bare } from '../../src/proof/index.js';
import { playWhatIsProved, prove } from './checked.js';
import { unit } from './forms.js';
import { told } from './told.js';

playWhatIsProved(1);

/** The report of one component, given both sides as compact text. */
function one(react: string, output: string, source: 'vue' | 'svelte' | 'angular' = 'vue'): ProofReport {
  const all = prove([unit('react', react)], [unit(source, output)]);
  assert.equal(all.length, 1, all.map((r) => r.component).join());
  return all[0]!;
}

const SWITCH = `
  import { cn } from '@/lib/utils'
  component Switch({ checked, defaultChecked = false, disabled, label, className, onCheckedChange }: { checked?: boolean; defaultChecked?: boolean; disabled?: boolean; label: string; className?: string; onCheckedChange?: (v: boolean) => void })
  cell inner: boolean = defaultChecked
  derived on = checked ?? inner
  function toggle = () => {
    if (disabled) return;
    $write(inner, !on);
    onCheckedChange?.(!on);
  }
  view <button type="button" role="switch" aria-checked={on} disabled={disabled} class={cn('track', on && 'track-on', className)} on:click={toggle}><span class="thumb"/>{label}</button>`;

test('prove: the same component, written with reads of the moment', () => {
  const r = one(
    SWITCH,
    `
  import { cn } from '@/lib/utils'
  component Switch({ checked, defaultChecked = false, disabled, label, className, onCheckedChange }: { checked?: boolean; defaultChecked?: boolean; disabled?: boolean; label: string; className?: string; onCheckedChange?: (v: boolean) => void })
  cell own: boolean = defaultChecked
  memo isOn = checked ?? own
  function flip = () => {
    if (disabled) return;
    const next = !isOn;
    $write(own, next);
    onCheckedChange?.(next);
  }
  view <button type="button" role="switch" aria-checked={isOn} disabled={disabled} class={cn('track', isOn && 'track-on', className)} on:click={flip}><span class="thumb"/>{label}</button>`,
  );
  assert.equal(r.verdict, 'proved', told(r));
});

test('prove: the state is read again after it was written', () => {
  const r = one(SWITCH, SWITCH);
  assert.equal(r.verdict, 'differs', told(r));
  const row = r.obligations.find((o) => o.id === 'Switch/view/0/click')!;
  assert.equal(row.verdict, 'differs');
  assert.match(row.reason!, /the Vue file reads `inner` after changing it; React would still see the old value/);
});

test('prove: a function that only a field hears gets the event of that field', () => {
  // the two fields differ by their title, so the function is compared on its own, away from the view
  const field = (on: string, title: string): string => `
    component Field({ label, onText }: { label: string; onText?: (v: string) => void })
    cell text: string = ''
    function change = (e) => { $write(text, e.${on}.value); onText?.(e.${on}.value) }
    view <input title={${title}} value={text} on:input={change}/>`;
  const r = one(field('target', 'label'), field('currentTarget', "label + '!'"));
  assert.equal(r.verdict, 'differs', told(r));
  assert.equal(r.obligations.find((o) => o.id === 'Field/functions/change')?.verdict, 'proved', told(r));
});

test('prove: where the element holds others, the event can come from one of them', () => {
  const rows = (on: string, title: string): string => `
    component Rows({ label, onPick }: { label: string; onPick?: (v: unknown) => void })
    function pick = (e) => onPick?.(e.${on})
    view <p title={${title}} on:click={pick}><b>a</b></p>`;
  const r = one(rows('target', 'label'), rows('currentTarget', "label + '!'"));
  assert.notEqual(r.obligations.find((o) => o.id === 'Rows/functions/pick')?.verdict, 'proved', told(r));
});

test('prove: a function that is also handed on is called with whatever its caller has', () => {
  const field = (on: string, title: string): string => `
    component Field({ label, onReady }: { label: string; onReady?: (f: unknown) => void })
    cell text: string = ''
    function change = (e) => $write(text, e.${on}.value)
    effect after [] { onReady?.(change) }
    view <input title={${title}} value={text} on:input={change}/>`;
  const r = one(field('target', 'label'), field('currentTarget', "label + '!'"));
  assert.notEqual(r.obligations.find((o) => o.id === 'Field/functions/change')?.verdict, 'proved', told(r));
});

test('prove: a caller names the two sides', () => {
  const view = (word: string): string => `component Word({ label }: { label: string })\nview <p title="${word}">{label}</p>`;
  const [a, b] = [unit('react', view('a')), unit('vue', view('b'))];
  const reason = (called?: { react: string; output: string }): string => bare([a], [b], { called })[0]!.obligations.find((o) => o.verdict === 'differs')!.reason!;
  assert.match(reason(), /React sets it to `'a'`, the Vue file sets it to `'b'`/);
  assert.match(reason({ react: 'the original', output: 'the new file' }), /the original sets it to `'a'`, the new file sets it to `'b'`/);
  const alone = bare([unit('react', 'component Shown({ n }: { n: string })\nview <b>{n}</b>'), a], [b], { called: { react: 'the original', output: 'the new file' } }).find((r) => r.component === 'Shown')!;
  assert.equal(alone.obligations[0]!.reason, 'the original exports `Shown`; the new file has nothing of that name.');
});
