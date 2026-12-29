import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { ProofReport } from '../../src/form/proof-types.js';
import type { FormSource } from '../../src/form/types.js';
import { playWhatIsProved, prove } from './checked.js';
import { unit } from './forms.js';
import { told } from './told.js';

playWhatIsProved(8);

/**
 * `close`, `reset` or `select` on an element is the browser's; on what a hook or a parent gave it is somebody's code,
 * which can lead anywhere. A parent holds `open()` of this component, so somebody's code can write `on` and `store` at
 * once. After it, Vue reads the new value where React keeps the one of its render.
 */
const component = (click: string): string => `
  import { useStore } from './store'
  import { bus } from './bus'
  component C({ n, api, field, onDone }: { n: number; api: Api; field: RefObject<HTMLInputElement>; onDone?: (v: unknown) => void })
  cell on = false
  hook store = useStore()
  element root
  expose { open: () => $write(on, true) }
  view <dialog ref={root}><input on:focus={() => $write(on, !$latest(on))}/><button on:click={(e) => { ${click} }}>{on ? n : store.value}</button></dialog>`;

const report = (click: string, source: FormSource = 'vue'): ProofReport => prove([unit('react', component(click))], [unit(source, component(click))])[0]!;

const BROWSERS = [
  'root.current?.scrollTo(0, 0); onDone?.(on)',
  'e.currentTarget.setPointerCapture(e.pointerId); onDone?.(on)',
  'root.current?.querySelector("p")?.scrollBy(1, 1); onDone?.(store.value)',
  'const el = root.current; if (el) { el.scroll(0, 1); onDone?.(on) }',
  'e.target.select(); onDone?.(on)',
  'document.getSelection()?.removeAllRanges; const c = document.createElement("canvas").getContext("2d"); c?.save(); onDone?.(on)',
  'const o = new ResizeObserver(() => {}); o.disconnect(); onDone?.(on)',
  // nothing that hears of a closed dialog writes `store`
  'root.current?.close(); onDone?.(n)',
];
const SOMEBODYS: [click: string, says: RegExp][] = [
  ['store.select(n); onDone?.(on)', /`on`/],
  ['store.reset(); onDone?.(store.value)', /`store|\.value/],
  ['api.close(); onDone?.(on)', /`on`/],
  ['bus.scrollTo(n); onDone?.(on)', /`on`/],
  ['field.current?.focus(); onDone?.(on)', /`on`/],
  ['const s = store.open(); s.cancel(); onDone?.(on)', /`on`/],
  ['store.push(n); onDone?.(on)', /`on`/],
  ['store.matches("p"); onDone?.(on)', /`on`/],
  // the browser fires `focus` before it returns, and the handler of the field writes `on`
  ['root.current?.focus(); onDone?.(on)', /`on`/],
];

for (const click of BROWSERS) {
  test(`receivers: the browser's own, ${click.split(';')[0]}`, () => {
    const r = report(click);
    assert.equal(r.verdict, 'proved', told(r));
  });
}
for (const [click, says] of SOMEBODYS) {
  test(`receivers: somebody's code, ${click.split(';')[0]}`, () => {
    const r = report(click);
    assert.notEqual(r.verdict, 'proved', told(r));
    assert.match(r.obligations.find((o) => o.id === 'C/view/0.1/click')?.reason ?? '', says, told(r));
  });
}

test('receivers: a listener kept by somebody else can be set off by any call of theirs', () => {
  const steps = (kept: string): string => component('bus.fire(); onDone?.(n > 1 ? late : 0)').replace('cell on', 'cell late = 0\n  cell on').replace('  view', `  effect after mount { const f = () => $write(late, 1); ${kept}.addEventListener("x", f); return () => ${kept}.removeEventListener("x", f) }\n  view`);
  const both = (text: string): ProofReport => prove([unit('react', text)], [unit('vue', text)])[0]!;
  assert.equal(both(steps('window')).verdict, 'proved', told(both(steps('window'))));
  const r = both(steps('bus'));
  assert.notEqual(r.verdict, 'proved', told(r));
  assert.match(told(r), /`late`/);
});
