/**
 * Which components receive a file's banked markup on Angular (targets/angular/bank/receivers.ts), so that only their
 * reads of it switch to `[morphNode]` and every other file prints as before; and which callers stay refused.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lowerModule } from '../../src/ir/lower.js';
import type { ModuleIR } from '../../src/ir/model.js';
import { bankReceivers, markupHolders, markupKeys, readsOfProp } from '../../src/targets/angular/bank/receivers.js';
import { print } from '../../src/analyzer/parse.js';

const lower = (code: string, file = '/virtual/Demo.tsx'): ModuleIR => lowerModule(code, { file, importedHook: () => null });

const DEMO = `import { Options } from './Options';
const OPTIONS = [{ label: 'Bolt', icon: <svg viewBox="0 0 8 8"><circle cx="4" cy="4" r="3" /></svg> }, { label: 'Plain', icon: 'P' }];
const MORE = [...OPTIONS, { label: 'Extra', icon: 'E' }];
const PLAIN = ['a', 'b'];
export default function Demo() {
  return <div><Options options={OPTIONS} /><Options options={MORE} title={PLAIN[0]} /></div>;
}
`;

test('Angular bank receivers: the data holding banked markup, and the component props it is passed to', () => {
  const mod = lower(DEMO);
  const values = new Set((mod.markupValues ?? []).map((v) => v.name));
  assert.equal(values.size, 1);
  const holders = markupHolders(mod, values);
  // the value, the data that names it, and data built from that data; not unrelated data
  assert.ok(holders.has('OPTIONS') && holders.has('MORE'));
  assert.ok(!holders.has('PLAIN'));
  const { receivers, refused } = bankReceivers(mod, holders);
  assert.equal(refused, null);
  assert.deepEqual(receivers, [{ tag: 'Options', prop: 'options', line: 6 }]);
});

const receiversOf = (code: string): ReturnType<typeof bankReceivers> => {
  const mod = lower(code);
  const values = new Set((mod.markupValues ?? []).map((v) => v.name));
  assert.ok(values.size > 0, 'the data is banked by lowering');
  return bankReceivers(mod, markupHolders(mod, values), markupKeys(mod, values));
};

test('Angular bank receivers: values computed from the data are received; reads of plain data out of it are free; others refuse, located', () => {
  // a value computed from the data (a choice, a slice) is what the component receives
  const computed = receiversOf(`import { Options } from './Options';
const OPTIONS = [{ id: 'a', label: 'Bolt', icon: <b>!</b> }, { id: 'b', label: 'Plain', icon: 'P' }];
export default function Demo({ n, on }: { n: number; on: boolean }) {
  return <Options options={on ? OPTIONS.slice(0, n) : []} count={OPTIONS.length} onPick={(id: string) => console.log(OPTIONS.find((o) => o.id === id)?.label)} />;
}
`);
  assert.equal(computed.refused, null);
  // (`count` reads only the length, the handler only a label: neither receives markup)
  assert.deepEqual(computed.receivers, [{ tag: 'Options', prop: 'options', line: 4 }]);
  // a handler that hands the data on may carry the markup into code that sees a value: refused, at its line
  const handed = receiversOf(`import { Options } from './Options';
const OPTIONS = [{ id: 'a', label: 'Bolt', icon: <b>!</b> }, { id: 'b', label: 'Plain', icon: 'P' }];
export default function Demo() {
  return <div onClick={() => console.log(OPTIONS)}>
    <Options options={OPTIONS} />
  </div>;
}
`);
  assert.equal(handed.refused, '<div> reads it in a handler');
  assert.equal(handed.line, 4);
  // so is reading a markup key in script code
  const keyed = receiversOf(`import { Options } from './Options';
const OPTIONS = [{ id: 'a', label: 'Bolt', icon: <b>!</b> }, { id: 'b', label: 'Plain', icon: 'P' }];
export default function Demo() {
  return <Options options={OPTIONS} onPick={(id: string) => console.log(OPTIONS.find((o) => o.id === id)?.icon)} />;
}
`);
  assert.equal(keyed.refused, '<Options> reads it in a handler');
});

test('Angular bank receivers: inside the receiver, the reads that come through the prop, through loops too', () => {
  const mod = lower(
    `import type { ReactNode } from 'react';
export interface Option { label: string; icon: ReactNode }
export function Options({ options, title }: { options: Option[]; title?: ReactNode }) {
  return <section><h2>{title}</h2><ul>{options.map((o) => <li key={o.label}>{o.icon}<span>{o.label}</span></li>)}</ul><p>{options.length}</p></section>;
}
`,
    '/virtual/Options.tsx',
  );
  const comp = mod.components[0];
  assert.ok(comp);
  const reads = [...readsOfProp(comp, 'options')].map((n) => print(n.expr)).sort();
  // (the emitter takes only those React's types mark as possibly markup: `o.icon`, not `o.label` or the length)
  assert.deepEqual(reads, ['o.icon', 'o.label', 'options.length']);
  // a ReactNode prop rendered whole (`{title}`) is the slot path's (a slot node, not a read): never switched
  assert.equal(readsOfProp(comp, 'title').size, 0);
  assert.equal(readsOfProp(comp, 'missing').size, 0);
});
