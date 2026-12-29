import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { FormSource } from '../../src/form/types.js';
import type { ProofReport } from '../../src/form/proof-types.js';
import { playWhatIsProved, prove } from './checked.js';
import { unit } from './forms.js';
import { told } from './told.js';

playWhatIsProved(6);

/** A list whose items close by themselves: the timer of each starts over when it is given another `onClose`. */
const ITEM = `
  component Item({ id, onClose }: { id: string; onClose: (id: string) => void })
  effect after [id, onClose] { const t = setTimeout(() => onClose(id), 500); return () => clearTimeout(t) }
  view <li>{id}</li>`;
const list = (steps: string, given = 'close', item = ITEM): string => `${item}
  component List({ start }: { start: string[] })
  cell ids = start
${steps.trim().split('\n').map((l) => `  ${l.trim()}`).join('\n')}
  view <ul>{ids.map((id) => <Item key={id} id={id} onClose={${given}}/>)}</ul>`;
const CLOSE = '(id: string) => $write(ids, $latest(ids).filter((x) => x !== id))';

const reports = (react: string, output = react, source: FormSource = 'vue'): Map<string, ProofReport> => new Map(prove([unit('react', react)], [unit(source, output)]).map((r) => [r.component, r]));
const ofList = (react: string, output = react, source: FormSource = 'vue'): ProofReport => reports(react, output, source).get('List')!;
const row = (r: ProofReport, id: string): ProofReport['obligations'][number] => {
  const o = r.obligations.find((x) => x.id === `${r.component}/${id}`);
  assert.ok(o, `no row ${id} in\n${told(r)}`);
  return o;
};

test('renewed: a function made on every render starts the timer of a child over, and one made for good does not', () => {
  const r = ofList(list(`function close = ${CLOSE}`));
  assert.equal(r.verdict, 'differs', told(r));
  const o = row(r, 'view/0.0.0/onClose/another one');
  assert.match(o.reason!, /React makes `onClose` anew whenever `List` renders, and `Item` runs its effect again each time \(Component\.tsx:\d+\); the Vue file always gives the same one/);
});

test('renewed: the same function kept with useCallback is one for good on both sides', () => {
  const r = ofList(list(`function close mount = ${CLOSE}`), list(`function close = ${CLOSE}`));
  assert.equal(r.verdict, 'proved', told(r));
});

test('renewed: a callback kept until some state changes is another one then', () => {
  const steps = (deps: string): string => `cell n = 0\nfunction close ${deps} = (id: string) => { $write(n, n + 1); $write(ids, $latest(ids).filter((x) => x !== id)) }`;
  const r = ofList(list(steps('[n]')), list(steps('')));
  assert.equal(r.verdict, 'differs', told(r));
  assert.match(row(r, 'view/0.0.0/onClose/another one').reason!, /React gives another `onClose` when `n` changes/);
});

test('renewed: nobody notices a listener that is taken away and added again', () => {
  const item = `
  component Item({ id, onClose }: { id: string; onClose: (id: string) => void })
  effect after [id, onClose] { const f = () => onClose(id); window.addEventListener('blur', f); return () => window.removeEventListener('blur', f) }
  view <li>{id}</li>`;
  const r = ofList(list(`function close = ${CLOSE}`, 'close', item));
  assert.equal(r.verdict, 'proved', told(r));
});

test('renewed: a component between the two only hands it on, so the one around it is asked', () => {
  const text = `${ITEM}
  component Row({ id, done }: { id: string; done: (id: string) => void })
  view <div><Item id={id} onClose={done}/></div>
  component List({ start }: { start: string[] })
  cell ids = start
  function close = ${CLOSE}
  view <ul>{ids.map((id) => <Row key={id} id={id} done={close}/>)}</ul>`;
  const all = reports(text);
  assert.equal(all.get('Row')!.verdict, 'proved', told(all.get('Row')!));
  assert.equal(row(all.get('List')!, 'view/0.0.0/done/another one').verdict, 'differs');
});

test('renewed: an arrow in the markup is new on every render on both sides, and the two render at other moments', () => {
  const r = ofList(list('', `${CLOSE}`));
  assert.equal(r.verdict, 'open', told(r));
  assert.match(row(r, 'view/0.0.0/onClose/another one').reason!, /do not always render at the same moments/);
});

test('renewed: what an effect does not run again for may be another one', () => {
  const item = `
  component Item({ id, onClose }: { id: string; onClose: (id: string) => void })
  effect after [id] { document.title = id }
  view <li><button on:click={() => onClose(id)}>{id}</button></li>`;
  const r = ofList(list(`function close = ${CLOSE}`, 'close', item));
  assert.equal(r.verdict, 'proved', told(r));
});

test('renewed: a hook that starts a timer over asks the ones that call it', () => {
  const text = (kept: string): string => `
  hook-def useLater(run: () => void, ms: number)
  effect after [run, ms] { const t = setTimeout(run, ms); return () => clearTimeout(t) }
  returns {}
  component Panel({ ms }: { ms: number })
  cell open = true
  cell n = 0
  function shut ${kept} = () => $write(open, false)
  hook {} = useLater(shut, ms)
  view <button data-open={open} on:click={() => $write(n, $latest(n) + 1)}>{n}</button>`;
  const r = reports(text(''));
  assert.match(row(r.get('Panel')!, 'hooks/0/0/another one').reason!, /React makes the value anew whenever `Panel` renders, and `useLater` runs its effect again/);
  const kept = reports(text('mount'), text('')).get('Panel')!;
  assert.equal(kept.verdict, 'proved', told(kept));
});

test('renewed: an object in a context is another one on every render, unless a memo keeps it', () => {
  const text = (value: string): string => `
  context Closing = null
  component Item({ id }: { id: string })
  uses closing = Closing
  effect after [closing, id] { const t = setTimeout(() => closing.close(id), 500); return () => clearTimeout(t) }
  view <li>{id}</li>
  component List({ start }: { start: string[] })
  cell ids = start
  function close mount = ${CLOSE}
  ${value}
  provide Closing = value
  view <ul>{ids.map((id) => <Item key={id} id={id}/>)}</ul>`;
  const output = text('memo value = { close, ids }').replace('close mount', 'close');
  const each = reports(text('derived value = { close, ids }'), output).get('List')!;
  assert.match(row(each, 'context/provides Closing/another one').reason!, /React makes the value anew whenever `List` renders/);
  const kept = reports(text('memo value [close, ids] = { close, ids }'), output).get('List')!;
  assert.equal(row(kept, 'context/provides Closing/another one').verdict, 'proved', told(kept));
});

test('renewed: a component whose parents are not at hand says what it takes for granted', () => {
  const r = reports(ITEM).get('Item')!;
  assert.equal(r.verdict, 'proved', told(r));
  assert.ok(r.outside.some((s) => /^A parent gives another `onClose` at the same moments on both sides: Item runs an effect again for it/.test(s)), told(r));
});

test('renewed: which function listens is not seen by an output, and a parent that gives React another one is still found', () => {
  const heard = ITEM.replace('  effect', '  listens onClose\n  effect').replace('[id, onClose]', '[id]');
  const alone = reports(ITEM, heard, 'angular').get('Item')!;
  assert.equal(alone.verdict, 'proved', told(alone));
  assert.ok(alone.outside.some((s) => /^Parents keep one `onClose`: React runs the effect again for another function/.test(s)), told(alone));
  assert.equal(reports(ITEM, heard.replace('  listens onClose\n', ''), 'angular').get('Item')!.verdict, 'differs');
  const steps = `function close = ${CLOSE}`;
  const parent = ofList(list(steps), list(steps, 'close', heard), 'angular');
  assert.equal(parent.verdict, 'differs', told(parent));
  assert.match(row(parent, 'view/0.0.0/onClose/another one').reason!, /React makes `onClose` anew whenever `List` renders/);
});
