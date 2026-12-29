import { test } from 'node:test';
import assert from 'node:assert/strict';
import { looked } from './looked.js';

const PARTS = `import type { ReactNode } from 'react';
function Badge({ children }: { children: ReactNode }) { return <span className="inline-flex rounded bg-red-100 px-2">{children}</span>; }
function Pill({ label }: { label: string }) { return <button className="rounded bg-black px-3 text-white">{label}</button>; }
function Card({ children }: { children: ReactNode }) { return <section className="rounded bg-white p-4 text-right">{children}</section>; }
function Bar({ children }: { children: ReactNode }) { return <section className="flex">{children}</section>; }
`;
const drawn = async (inside: string): Promise<string> => {
  const { code, diagnostics } = await looked(`${PARTS}export function App({ on }: { on: boolean }) { return ${inside}; }`);
  // not every one of the parts is used in each
  assert.deepEqual(diagnostics.filter((d) => d.code !== 'native-place').map((d) => d.message), []);
  const from = code.indexOf('return', code.indexOf('function App'));
  return code.slice(from, code.indexOf('const styles')).replace(/\s+/g, ' ');
};

test('a component that is a box in a line keeps its width in a block, though rows show it as well', async () => {
  const both = await drawn('<div><p>words</p><Badge>one</Badge><div className="flex"><Badge>two</Badge></div></div>');
  assert.match(both, /<View style=\{styles\.appLine\}><Badge>one<\/Badge><\/View><View style=\{styles\.row\}><Badge>two<\/Badge><\/View>/);
  const known = await drawn('<div><p>words</p><Badge>one</Badge></div>');
  assert.match(known, /<\/(?:Scoped)?Text><Badge>one<\/Badge><\/View>/);
  const centred = await looked(`${PARTS}export function App() { return <div className="text-center"><Pill label="Go" /></div>; }`);
  assert.equal(centred.style('app')['justifyContent'], 'center');
  assert.equal(centred.style('app')['flexDirection'], 'row');
});

test('a line is there only while the box in it is', async () => {
  const code = await drawn('<div><p>words</p>{on && <Badge>one</Badge>}<p>more</p><div className="flex"><Badge>two</Badge></div></div>');
  assert.match(code, /\{on && <View style=\{\{ flexDirection: 'row'|\{on && <View style=\{styles\.\w+\}><Badge>/);
});

test('boxes in a line that are given to a component stand in one where its box says', async () => {
  const card = await drawn('<Card><h3>Title</h3><Pill label="No" /> <Pill label="Yes" /></Card>');
  assert.match(card, /<View style=\{\{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'flex-end', columnGap: 4 \}\}><Pill label="No" \/><Pill label="Yes" \/><\/View><\/Card>/);
  assert.match(await drawn('<Bar><Pill label="No" /><Pill label="Yes" /></Bar>'), /<Bar><Pill label="No" \/><Pill label="Yes" \/><\/Bar>/);
  assert.match(await drawn('<Card>words <Badge>one</Badge></Card>'), /<Card>words <Badge>one<\/Badge><\/Card>/);
});
