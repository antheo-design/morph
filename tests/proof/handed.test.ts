import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { FormNode, FormSource, FormUnit } from '../../src/form/types.js';
import type { ProofReport } from '../../src/form/proof-types.js';
import { playWhatIsProved, prove } from './checked.js';
import { unit } from './forms.js';
import { told } from './told.js';

playWhatIsProved(12);

/** Both sides from the same text: React reads the state of its render, the other side the state of the moment. */
function both(text: string, source: FormSource = 'vue'): Map<string, ProofReport> {
  return new Map(prove([unit('react', text)], [unit(source, text)]).map((r) => [r.component, r]));
}
const row = (r: ProofReport, id: string): ProofReport['obligations'][number] => {
  const o = r.obligations.find((x) => x.id === id);
  assert.ok(o, `no row ${id} in\n${told(r)}`);
  return o;
};

test('handed: a library component is trusted to call one function once, and the report says so', () => {
  const r = both(`
    import { Button } from './button'
    component Counter({ onAdd }: { onAdd?: () => void })
    cell count = 0
    view <div>{count}<Button onClick={() => { onAdd?.(); $write(count, count + 1) }}>Add</Button></div>`).get('Counter')!;
  assert.equal(r.verdict, 'proved', told(r));
  assert.ok(r.outside.includes('<Button> calls `onClick` at most once before React renders again.'), told(r));
});

test('handed: two functions of one library component may run in one go, so what the second reads stays open', () => {
  const r = both(`
    import { Slider } from './slider'
    component Volume({ save }: { save: (v: number) => void })
    cell volume = 0
    view <Slider value={volume} onValueChange={(v) => $write(volume, v)} onValueCommit={() => save(volume)}/>`).get('Volume')!;
  assert.equal(r.verdict, 'open', told(r));
  assert.match(row(r, 'Volume/view/0/onValueCommit').reason!, /the Vue file reads `volume` when the function runs/);
});

test('handed: a component of the project is asked what it calls in one go', () => {
  const parts = (handler: string): string => `
    component Step({ onStep }: { onStep: () => void })
    view <button on:click={() => { ${handler} }}>+</button>
    component Counter({ label }: { label: string })
    cell count = 0
    view <div>{label}{count}<Step onStep={() => $write(count, count + 1)}/></div>`;
  assert.equal(both(parts('onStep()')).get('Counter')!.verdict, 'proved');
  const twice = both(parts('onStep(); onStep()'));
  assert.equal(twice.get('Step')!.verdict, 'proved');
  assert.match(row(twice.get('Counter')!, 'Counter/view/0.2/onStep/in one go').reason!, /<Step> calls `onStep` twice in one go. The first changes `count`/);
});

test('handed: effects of one commit run in one go too', () => {
  const r = both(`
    component Probe({ value, onOpen, onClose }: { value: string; onOpen: () => void; onClose: () => void })
    effect after [value, onOpen, onClose] { onOpen(); return () => onClose() }
    view <i>{value}</i>
    component Host({ value }: { value: string })
    cell open = false
    cell last = false
    view <div data-last={last}><Probe value={value} onOpen={() => $write(open, true)} onClose={() => $write(last, open)}/></div>`).get('Host')!;
  assert.equal(r.verdict, 'open', told(r));
});

test('handed: what a hook gives back is asked of the components that call it', () => {
  const parts = (handler: string): string => `
    hook-def useOpen()
    cell open = false
    function toggle = () => $write(open, !open)
    returns { open, toggle }
    component Menu({ label }: { label: string })
    hook { open, toggle } = useOpen()
    view <button aria-expanded={open} on:click={() => { ${handler} }}>{label}</button>`;
  const once = both(parts('toggle()'));
  assert.equal(once.get('useOpen')!.verdict, 'proved', told(once.get('useOpen')!));
  assert.equal(once.get('Menu')!.verdict, 'proved', told(once.get('Menu')!));
  const twice = both(parts('toggle(); toggle()'));
  assert.match(row(twice.get('useOpen')!, 'useOpen/returns/in one go').reason!, /a component calls `toggle` of `useOpen` twice in one go/);
  assert.equal(twice.get('Menu')!.verdict, 'open');
});

test('bubbles: a handler further out sees what the first one wrote, but not in React', () => {
  const parts = (inner: string): string => `
    component Row({ log }: { log: (n: number) => void })
    cell n = 0
    view <div on:click={() => log(n)}><button on:click={${inner}}>+</button></div>`;
  const r = both(parts('() => $write(n, n + 1)')).get('Row')!;
  assert.equal(row(r, 'Row/view/0.0/click').verdict, 'proved');
  assert.equal(row(r, 'Row/view/0/click').verdict, 'proved');
  assert.equal(row(r, 'Row/view/0.0/click and around it').verdict, 'differs');
  assert.match(row(r, 'Row/view/0.0/click and around it').reason!, /the Vue file reads `n` after changing it; React would still see the old value/);
  // a stopped event never gets there, and one that writes nothing the other reads does no harm
  assert.equal(both(parts('(e) => { e.stopPropagation(); $write(n, n + 1) }')).get('Row')!.verdict, 'proved');
  assert.equal(both(parts('(e) => e.preventDefault()')).get('Row')!.verdict, 'proved');
});

test('bubbles: a component inside an element may let the event go on to it', () => {
  const parts = (inner: string): string => `
    import { Button } from './button'
    component Row({ log }: { log: (n: number) => void })
    cell n = 0
    view <div on:click={() => log(n)}><Button onClick={${inner}}>+</Button></div>`;
  assert.equal(both(parts('() => $write(n, 5)')).get('Row')!.verdict, 'open');
  assert.equal(both(parts('(e) => { e.stopPropagation(); $write(n, 5) }')).get('Row')!.verdict, 'proved');
});

/** A component whose button calls the parent and reads its state after that; `gives` is how a writer of it gets out. */
const reads = (gives: string): string => `
    component C({ api, onChange }: { api: { on: (f: unknown) => void }; onChange?: (n: number) => void })
    cell count = 0
${gives}
    view <button on:click={() => { onChange?.(1); onChange?.(count) }}>{count}</button>`;

test('handed: a function that got out under a local name, in an object or by way of another, can still be called', () => {
  const bump = '() => $write(count, $latest(count) + 1)';
  assert.equal(both(reads(`    effect after mount { const bump = ${bump}; bump() }`)).get('C')!.verdict, 'proved', 'nobody else holds it');
  for (const gives of [
    `    effect after mount { api.on(${bump}) }`,
    `    effect after mount { const bump = ${bump}; api.on(bump) }`,
    `    effect after mount { let bump; bump = ${bump}; api.on(bump) }`,
    `    effect after mount { function bump() { $write(count, 5) } const all = { bump }; api.on([all]) }`,
    `    derived actions = { bump: ${bump} }\n    effect after mount { api.on(actions) }`,
    `    taken { bump } = { bump: ${bump} }\n    effect after mount { api.on(bump) }`,
    `    function a = (n) => n ? b(n) : null\n    function b = (n) => n > 1 ? a(n) : ${bump}\n    effect after mount { a(0); api.on(b(1)) }`,
    `    function b = (n) => n > 1 ? a(n) : null\n    function a = (n) => n ? b(n) : ${bump}\n    effect after mount { api.on(a(1)); api.on(b(2)) }`,
  ]) {
    const r = both(reads(gives)).get('C')!;
    assert.notEqual(r.verdict, 'proved', gives);
  }
});

test('handed: a function named in a row is as good as one written in place', () => {
  const list = (row: string): string => `
    import { Row, Frame } from './row'
    component C({ items, save }: { items: string[]; save: (n: number) => void })
    cell count = 0
    view <Frame onLeave={() => save(count)}>{items.map((i, k) => { ${row} })}</Frame>`;
  const [inPlace, named] = [both(list('return <Row key={i} onPick={() => $write(count, k)}/>')).get('C')!, both(list('const pick = () => $write(count, k); return <Row key={i} onPick={pick}/>')).get('C')!];
  assert.equal(inPlace.verdict, 'open', told(inPlace));
  assert.equal(named.verdict, 'open', told(named));
});

/** A component that hands the rest of its props on to one of a library. */
const wraps = (view: string): string => `
  import { Box } from 'ui'
  component C({ n, onAdd, ...rest }: { n: number; onAdd?: (n: number) => void })
  view ${view}`;
const compared = (react: string, output: string, change = (_: FormUnit): void => {}): ProofReport => {
  const [a, b] = [unit('react', wraps(react)), unit('vue', wraps(output))];
  change(a);
  return prove([a], [b])[0]!;
};

test('handed: a prop before a spread is not one after it', () => {
  const [before, after] = ['<Box size={n} onClick={() => onAdd?.(n)} {...rest}/>', '<Box {...rest} size={n} onClick={() => onAdd?.(n)}/>'];
  for (const view of [before, after]) {
    const r = compared(view, view);
    assert.equal(r.verdict, 'proved', told(r));
    assert.ok(r.outside.some((o) => /every parent writes it in that framework's way/.test(o)), told(r));
  }
  for (const [x, y] of [[before, after], [after, before]] as const) {
    const r = compared(x, y);
    assert.equal(r.verdict, 'open', told(r));
    for (const id of ['size', 'onClick']) assert.ok(r.obligations.some((o) => o.id.includes(`/${id}`) && /beside a spread that may hold it too/.test(o.reason ?? '')), told(r));
  }
});

test('handed: a slot React writes before a spread can be replaced by it, and one between the tags cannot', () => {
  const view = '<Box {...rest}><b>{n}</b></Box>';
  const box = (u: FormUnit): Extract<FormNode, { kind: 'component' }> => {
    const node = u.components[0]!.view;
    assert.ok(node.kind === 'component');
    return node;
  };
  assert.equal(compared(view, view).verdict, 'proved');
  // `<Box children={…} {...rest}/>`: written before the spread
  const r = compared(view, view, (u) => void (box(u).slots[0]!.after = 0));
  assert.equal(r.verdict, 'open', told(r));
  assert.match(row(r, 'C/view/0/replaced').reason!, /React spreads props on <Box> after the content/);
  // `<Box {...rest} children={…}/>`: written after it
  assert.equal(compared(view, view, (u) => void (box(u).slots[0]!.after = 1)).verdict, 'proved');
});

test('handed: an animation prop before a spread is not one after it', () => {
  const [before, after] = ['<motion.div initial={{ x: 0 }} {...rest}>{n}</motion.div>', '<motion.div {...rest} initial={{ x: 0 }}>{n}</motion.div>'];
  assert.equal(compared(before, before).verdict, 'proved');
  const r = compared(before, after);
  assert.equal(r.verdict, 'open', told(r));
  assert.match(row(r, 'C/view/0/motion initial').reason!, /React spreads props after `initial`/);
});
