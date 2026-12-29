import { test } from 'node:test';
import assert from 'node:assert/strict';
import { looked } from './looked.js';

const CSS = '* { box-sizing: border-box } .out { position: absolute; top: 0 } .in { position: relative } .high { position: relative; z-index: 10 } .field { background: white; height: 30px } .around { position: relative }';
const layers = async (inside: string, more = ''): Promise<Record<string, unknown>> => {
  const { style, code, diagnostics } = await looked(`import './src.css';
import type { ReactNode } from 'react';
${more}
export function App() { return <div className="around">${inside}</div>; }`, { 'src.css': `${CSS} .out { left: 1px } .late { position: absolute; bottom: 0 }` });
  assert.deepEqual(diagnostics.map((d) => d.message), []);
  const names = [...code.matchAll(/^ {2}(\w+): \{$/gm)].map(([, name]) => name!);
  return Object.fromEntries(names.flatMap((name) => ['zIndex', 'isolation'].flatMap((key) => (style(name)[key] === undefined ? [] : [[`${name} ${key}`, style(name)[key]]]))));
};

test('what is out of the flow is painted over what follows it in the flow, and stays in its box', async () => {
  const icon = await layers('<i className="out" /><input className="field" />');
  assert.deepEqual(icon, { 'app isolation': 'isolate', 'emphasis zIndex': 1 });
  // what is placed and comes later is painted over both
  const three = await layers('<i className="out" /><p>words</p><b className="late">x</b>');
  assert.deepEqual(three, { 'app isolation': 'isolate', 'emphasis zIndex': 1, 'strong zIndex': 1 });
});

test('the same holds where the one or the other is a component, or is handed to one', async () => {
  const badge = await layers('<Badge /><Field />', 'const Badge = () => <i className="out" />;\nconst Field = () => <input className="field" />;');
  assert.deepEqual(badge, { 'badge zIndex': 1, 'app isolation': 'isolate' });
  const handed = await layers('<Box><p>words</p></Box>', 'const Box = ({ children }: { children: ReactNode }) => <section className="in"><i className="out" />{children}</section>;');
  assert.deepEqual(handed, { 'box isolation': 'isolate', 'emphasis zIndex': 1 });
});

test('nothing is put over what a browser paints later or higher', async () => {
  assert.deepEqual(await layers('<i className="out" /><p className="in">words</p>'), {});
  assert.deepEqual(await layers('<p>words</p><i className="out" />'), {});
  assert.deepEqual(await layers('<i className="out" /><section><p className="in">words</p></section>'), {});
  assert.deepEqual(await layers('<i className="out" /><section className="high">words</section>'), { 'section zIndex': 10 });
  // a menu that may lie over what comes after the box is not kept in it
  assert.deepEqual(await layers('<i className="out" /><input className="field" /><section className="high">menu</section>'), { 'emphasis zIndex': 1, 'section zIndex': 10 });
});
