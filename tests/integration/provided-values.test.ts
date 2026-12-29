import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { proveFile } from '../../src/proof/index.js';
import { tempProject } from '../helpers.js';
import { NO_PAGE } from '../readers/page.js';
import { besideReact, refusesLikeReact } from './beside.js';

/**
 * What a provider gives is made from its own props. Angular builds everything a template holds before it sets the first
 * input, so nothing inside may read the value while it is built: React opens "b" here, and so does each of them.
 */
const PARTS = `import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
interface Group { open: string; setOpen: (v: string) => void }
export const GroupContext = createContext<Group | null>(null);
function Group({ first, children }: { first: string; children: ReactNode }) {
  const [open, setOpen] = useState(first);
  return <GroupContext.Provider value={{ open, setOpen }}><div>{children}</div></GroupContext.Provider>;
}
`;
const GUARD = "if (!c) throw new Error('Item outside Group');";
const USE_OPEN = `function useOpen() { const c = useContext(GroupContext); ${GUARD} return c; }\n`;
const PLAIN_ITEM = `function Item({ id }: { id: string }) {
  const { open, setOpen } = useOpen();
  return <button aria-expanded={open === id} onClick={() => setOpen(id)}>{id}</button>;
}
`;
const APP = `export default function T({ start }: { start: string }) {
  return <Group first={start}><Item id="a" /><Item id="b" /></Group>;
}
`;
const item = (body: string): string => `function Item({ id }: { id: string }) {\n${body}\n}\n`;
const SHAPES: Record<string, string> = {
  'a hook that asks for its provider': PARTS + USE_OPEN + PLAIN_ITEM + APP,
  'a provider whose prop has a default': PARTS.replace('{ first, children }: { first: string;', "{ first = 'a', children }: { first?: string;") + USE_OPEN + PLAIN_ITEM + APP,
  'the question in other words': `${PARTS}function useOpen() { const c = useContext(GroupContext); if (c === null || typeof c === 'undefined') { throw new Error('Item outside Group'); } return c; }\n${PLAIN_ITEM}${APP}`,
  'the question in the component itself': PARTS + item(`  const c = useContext(GroupContext);\n  ${GUARD}\n  return <button aria-expanded={c.open === id} onClick={() => c.setOpen(id)}>{id}</button>;`) + APP,
  'state and a ref that start on it': PARTS + USE_OPEN + item("  const { open, setOpen } = useOpen();\n  const [was, setWas] = useState(open);\n  const first = useRef(open);\n  return <button aria-expanded={open === id} onClick={() => { setOpen(id); setWas(was + first.current); }}>{id} {was}</button>;") + APP,
  'state that starts on it in a hook, below another hook': `${PARTS}${USE_OPEN}function useFirst(more: string) { const { open } = useOpen(); const [first] = useState(open + more); return first; }\n${item('  const first = useFirst(id);\n  const { open, setOpen } = useOpen();\n  const again = useFirst(open);\n  return <button aria-expanded={open === id} onClick={() => setOpen(id)}>{first} {again}</button>;')}${APP}`,
  'two providers asked for in one question': `${PARTS}const SizeContext = createContext<number | undefined>(undefined);
function Sized({ n, children }: { n: number; children: ReactNode }) { return <SizeContext.Provider value={n}><section>{children}</section></SizeContext.Provider>; }
function useItem(id: string) {
  const c = useContext(GroupContext);
  const size = useContext(SizeContext);
  if (!(c && size !== undefined)) throw new Error('Item outside Group');
  const [was] = useState(c.open + size);
  const on = c.open === id;
  const pick = () => c.setOpen(id);
  return { on, was, pick };
}
${item('  const { on, was, pick } = useItem(id);\n  return <button aria-expanded={on} onClick={pick}>{id} {was}</button>;')}export default function T({ start }: { start: string }) {
  return <Sized n={start.length}><Group first={start}><Item id="a" /><Item id="b" /></Group></Sized>;
}
`,
  'a list of them': `${PARTS}${USE_OPEN}${PLAIN_ITEM}export default function T({ start }: { start: string }) {
  const [ids, setIds] = useState(['a', 'b']);
  return <div><Group first={start}>{ids.map((id) => <p key={id}><Item id={id} /></p>)}</Group><button onClick={() => setIds([...ids, 'c' + ids.length])}>more</button></div>;
}
`,
};
const ALONE = `${PARTS}${USE_OPEN}${PLAIN_ITEM}export default function T({ start }: { start: string }) {
  return <div><Group first={start}><i>in</i></Group><Item id="a" /></div>;
}
`;

describe('a value a provider gives is read when it is there', () => {
  for (const [name, code] of Object.entries(SHAPES)) {
    it(name, { skip: NO_PAGE }, async () => void (await besideReact({ 'T.tsx': code }, 'T.tsx', { props: { start: 'b' } })));
  }

  it('the hook and its context in files of their own', { skip: NO_PAGE }, async () => {
    const files = {
      'group.tsx': PARTS.replace('function Group(', 'export function Group('),
      'use-open.ts': `import { useContext } from 'react';\nimport { GroupContext } from './group';\nexport function useOpen() { const c = useContext(GroupContext); ${GUARD} return c; }\n`,
      'T.tsx': `import { useState } from 'react';\nimport { Group } from './group';\nimport { useOpen } from './use-open';\n${item('  const { open, setOpen } = useOpen();\n  const [was] = useState(open);\n  return <button aria-expanded={open === id} onClick={() => setOpen(id)}>{id} {was}</button>;')}${APP}`,
    };
    await besideReact(files, 'T.tsx', { props: { start: 'b' } });
  });

  it('a question about the result of another hook is asked once the inputs are set', { skip: NO_PAGE }, async () => {
    const hook = "function useGroup() { return useContext(GroupContext); }\nfunction useChecked(n: string) { const g = useGroup(); if (n.length > 3 || g === null) throw new Error('Item outside Group'); return n + '!'; }\n";
    const code = `${PARTS}${hook}${item('  const name = useChecked(id);\n  return <b>{name}</b>;')}${APP}`;
    await besideReact({ 'T.tsx': code }, 'T.tsx', { props: { start: 'b' }, says: ['render-statement'] });
    await refusesLikeReact({ 'T.tsx': code.replace('id="a"', 'id="long"') }, 'T.tsx', /Item outside Group/, { props: { start: 'b' }, says: ['render-statement'] });
  });

  it('and without a provider each of them says so, as React does', { skip: NO_PAGE }, async () => {
    const made = await refusesLikeReact({ 'T.tsx': ALONE }, 'T.tsx', /Item outside Group/, { props: { start: 'b' } });
    // in Angular already while it is built, from the context's own default and not from what a provider gives
    assert.match(made.angular!['t.ts']!, /if \(!hasProvider\(GroupContext, c\) && !c\(\)\) throw new Error\('Item outside Group'\);/);
    const inside = ALONE.replace(PLAIN_ITEM, item(`  const c = useContext(GroupContext);\n  ${GUARD}\n  return <b>{c.open}{id}</b>;`));
    await refusesLikeReact({ 'T.tsx': inside }, 'T.tsx', /Item outside Group/, { props: { start: 'b' } });
  });

  it('a hook that asks for its provider is read back as what React asks', async () => {
    const project = tempProject({ 'T.tsx': SHAPES['a hook that asks for its provider']! });
    try {
      const { reports } = await proveFile(project.file('T.tsx'), 'angular', { compile: { root: project.dir } });
      // what is left open is only how often the question is asked
      const open = reports.flatMap((r) => r.obligations.filter((o) => o.verdict !== 'proved' && !o.id.includes('/uses/')).map((o) => `${o.id} ${o.verdict}`));
      assert.deepEqual(open, ['useOpen/effects/0/runs open']);
    } finally {
      project.remove();
    }
  });
});
