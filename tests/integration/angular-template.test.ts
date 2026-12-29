import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { compileFile } from '../../src/pipeline.js';
import { tempProject } from '../helpers.js';
import { plainly, playAngular } from '../readers/angular/beside.js';
import { NO_PAGE } from '../readers/page.js';
import { CALLED, firstDifference, load, play } from '../readers/side-by-side.js';

/** What Angular's template does by itself and React does not: each component is played in both and has to end the same. */
const PROPS = { name: 'bob', onLog: CALLED };
async function template(code: string, props: Record<string, unknown> = PROPS): Promise<string> {
  const project = tempProject({ 'T.tsx': code });
  let files: Record<string, string>;
  try {
    const { targets } = await compileFile(project.file('T.tsx'), { root: project.dir, targets: ['angular'], typecheck: false });
    files = Object.fromEntries(targets[0]!.files.map((f) => [f.path, f.contents]));
  } finally {
    project.remove();
  }
  const inReact = plainly(await play((await load(code, 'T.tsx', null)).default, props, 26));
  const apart = firstDifference(inReact, plainly(await playAngular({ files, main: 't.ts', props, actions: 26 })));
  assert.equal(apart, null, `${JSON.stringify(apart, null, 1)}\n${files['t.ts']}`);
  return files['t.ts']!;
}

const HEAD = `import { useRef, useState } from 'react';
type Props = { name: string; onLog: (said: string) => void };
export default function T({ name, onLog }: Props) {
  const [n, setN] = useState(0);
  const box = useRef<HTMLButtonElement>(null);
`;

describe('Angular templates', () => {
  // the outer element says for each key whether the field kept the browser from doing its own
  const keys = (listener: string, before = ''): string => `${HEAD}  const [said, setSaid] = useState('');
${before}  return <div onKeyDown={(e) => setSaid((s) => s + (e.defaultPrevented ? 'P' : '-'))}><input onKeyDown={${listener}} /><p>{said} {n}</p><button ref={box} onClick={() => onLog(name)}>x</button></div>;
}
`;
  const LISTENERS: Record<string, string> = {
    'a step behind a test': keys("(e) => (e.key === 'Enter' || e.key === ' ') && box.current?.click()"),
    'a state set behind two tests': keys("(e) => e.key !== 'Enter' && n < 5 && setN(n + 1)"),
    'a step unless something': keys("(e) => e.key === 'Enter' || setN(n + 1)"),
    'a comparison and nothing more': keys("(e) => { setN(n + 1); e.key === 'Enter'; }"),
    'a function that gives false': keys('go', "  const go = (e: React.KeyboardEvent) => { if (e.key === 'Enter') return true; setN(n + 1); return false; };\n"),
    'a function that is called and gives a comparison': keys('() => go()', '  const go = () => { setN(n + 1); return n > 100; };\n'),
  };
  for (const [name, code] of Object.entries(LISTENERS)) it(`a listener does not stop the event: ${name}`, { skip: NO_PAGE }, async () => void (await template(code)));

  it('a listener that cannot give false stays as it is', { skip: NO_PAGE }, async () => {
    assert.match(await template(keys('() => setN(n + 1)')), /\(keydown\)="n\.set\(n\(\) \+ 1\)"/);
    assert.match(await template(keys("(e) => e.key === 'Enter' && setN(n + 1)")), /\(keydown\)="\$event\.key === 'Enter' \? n\.set\(n\(\) \+ 1\) : null"/);
  });

  const SPACES: Record<string, string> = {
    'after a condition': '<p>{n % 2 === 0 && <b>Unread</b>} <i>messages</i></p>',
    'after a choice': "<p>{n % 2 ? 'odd' : 'even'} <i>number</i></p>",
    'after a list': '<p>{[1, 2].map((x) => <b key={x}>{x}</b>)} <i>in all</i></p>',
    'after a condition and before a value': '<p>{n % 2 === 0 && <b>Sum</b>} {n}</p>',
    'between two conditions': '<p>{n > 0 && <b>one</b>} {n > 1 && <b>two</b>}</p>',
    'after an element and after a value': '<p><b>a</b> <i>b</i> {n} <u>c</u></p>',
  };
  for (const [name, jsx] of Object.entries(SPACES)) it(`a space stays: ${name}`, { skip: NO_PAGE }, async () => void (await template(`${HEAD}  return <div><button ref={box} onClick={() => setN(n + 1)}>+</button>${jsx}</div>;\n}\n`)));

  // the row counts how often its effect started
  const followed = (deps: string, item: string): string => `import { useEffect, useState } from 'react';
type Item = { id: string; tags: string[] | null; n: number };
function Row({ item }: { item: Item }) {
  const [starts, setStarts] = useState(0);
  useEffect(() => { setStarts((s) => s + 1); }, [${deps}]);
  return <i>{item.id} {item.n}, started {starts}</i>;
}
export default function T({ name }: { name: string }) {
  const [n, setN] = useState(0);
  return <div><button onClick={() => setN(n + 1)}>{n}</button><Row item={${item}} />{name}</div>;
}
`;
  const FOLLOWED: Record<string, string> = {
    'one field of an object that is made anew': followed('item.id', "{ id: 'a' + Math.floor(n / 3), tags: null, n }"),
    'two fields': followed('item.id, item.tags?.length', "{ id: 'a' + Math.floor(n / 4), tags: n % 3 ? ['x', 'y'] : ['z', 'w'], n }"),
    'a value worked out from it': followed("item.tags ? item.tags.join() : 'none'", "{ id: 'a', tags: n > 4 ? ['x'] : null, n }"),
  };
  for (const [name, code] of Object.entries(FOLLOWED)) it(`an effect starts again for what it lists and for nothing else: ${name}`, { skip: NO_PAGE }, async () => void (await template(code, { name: 'bob' })));
  it('the field an effect lists is a computed value', { skip: NO_PAGE }, async () => {
    assert.match(await template(FOLLOWED['one field of an object that is made anew']!, { name: 'bob' }), /private readonly itemId = computed\(\(\) => this\.item\(\)\.id\);/);
  });
});
