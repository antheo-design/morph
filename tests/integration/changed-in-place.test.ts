import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { CompileResult, WebTarget } from '../../src/types.js';
import { NO_PAGE } from '../readers/page.js';
import { converted, sameAsReact } from './same-as-react.js';

/** React shows what a list or an object holds whenever it renders, also when code changed it in place and set something else. */
const page = (state: string, change: string, shown: string, more = ''): string => `import { useMemo, useReducer, useRef, useState } from 'react';
type Row = { id: number; done: boolean };
${more}export default function T({ onLog }: { onLog: (said: unknown) => void }) {
  const [version, setVersion] = useState(0);
  ${state}
  const go = () => { ${change} setVersion(version + 1); };
  return <div><button onClick={go}>go</button>${shown}</div>;
}
`;
const ROWS = '<ul>{rows.map((row) => <li key={row.id}>{row.done ? "done" : "open"} {row.id}</li>)}</ul>';
const SHOWN: Record<string, string> = {
  'a list that is pushed to': page('const [rows] = useState<Row[]>([]);', 'rows.push({ id: version, done: false });', ROWS),
  'a row found in it': page('const [rows] = useState<Row[]>([{ id: 1, done: false }, { id: 2, done: false }]);', 'const row = rows.find((r) => r.id === 2); if (row) row.done = !row.done;', ROWS),
  'every row of it': page('const [rows] = useState<Row[]>([{ id: 1, done: false }, { id: 2, done: true }]);', 'for (const row of rows) row.done = !row.done;', ROWS),
  'a place in it': page("const [board] = useState<string[]>(() => Array(3).fill(''));", "board[version % 3] = version % 2 ? 'O' : 'X';", '<p>{board.map((c, i) => <b key={i}>{c || "-"}</b>)}</p>'),
  'a field of an object': page('const [prefs] = useState({ sound: false, level: 1 });', 'prefs.sound = !prefs.sound; prefs.level++;', '<p>{prefs.sound ? "on" : "off"} {prefs.level}</p>'),
  'a list in a ref': page('const rows = useRef<Row[]>([]);', 'rows.current.push({ id: version, done: false });', ROWS.replace('rows.map', 'rows.current.map')),
  'a ref that is given another value': page('const last = useRef("none");', 'last.current = "press " + version;', '<p>{last.current}</p>'),
  'a number in a ref, and what is worked out from it': page('const count = useRef(0);\n  const twice = count.current * 2;', 'count.current += 2;', '<p>{count.current} {twice}</p>'),
  'from the row itself': `import { useState } from 'react';
export default function T() {
  const [rows] = useState([{ id: 1, done: false }, { id: 2, done: false }]);
  const [, render] = useState(0);
  const [version, setVersion] = useState(0);
  return <ul>{rows.map((row) => <li key={row.id}><button onClick={() => { row.done = !row.done; setVersion(version + 1); }}>{row.done ? 'done' : 'open'}</button></li>)}</ul>;
}
`.replace('  const [, render] = useState(0);\n', ''),
};
const said = (result: CompileResult, target: WebTarget): string[] => result.targets.find((x) => x.target === target)!.diagnostics.filter((d) => d.code === 'changed-in-place').map((d) => `${d.line}: ${d.message}`);

describe('what is changed in place', () => {
  for (const [name, code] of Object.entries(SHOWN)) {
    // (Angular computes `twice` anew only for another value, and says so)
    it(`is shown: ${name}`, { skip: NO_PAGE }, () => sameAsReact(code, code.includes('twice') ? ['vue', 'svelte'] : undefined));
  }

  it('stays the very object where it is only read or set', async () => {
    const code = page('const [rows, setRows] = useState<Row[]>([]);\n  const cache = useRef(new Map<number, Row>());', 'const sorted = [...rows].sort((a, b) => a.id - b.id); cache.current.set(version, { id: version, done: false }); setRows(sorted);', ROWS);
    const { targets } = await converted(code);
    assert.deepEqual(targets.flatMap((x) => x.diagnostics.filter((d) => d.severity !== 'info')), []);
    assert.match(targets.find((x) => x.target === 'vue')!.files[0]!.contents, /rows = shallowRef/);
    assert.match(targets.find((x) => x.target === 'svelte')!.files[0]!.contents, /rows = \$state\.raw/);
  });

  it('is said where the output cannot see it', async () => {
    const map = await converted(page('const [seen] = useState(() => new Map<string, number>());', "seen.set('a', version);", '<p>{seen.size}</p>'));
    assert.deepEqual(said(map, 'vue'), []);
    assert.match(said(map, 'svelte')[0]!, /^6: seen is changed in place and shown\. .* Svelte does not look into a Map or a Set\. Where it is changed, set a new one\.$/);

    const game = await converted(page('const [game] = useState(() => new Game());', 'game.score++;', '<p>{game.score}</p>', 'class Game { #secret = 1; score = 0; get double() { return this.#secret * 2; } }\n'));
    for (const target of ['vue', 'svelte'] as const) assert.match(said(game, target)[0]!, /does not look into an instance of a class/, target);

    const worked = await converted(SHOWN['a number in a ref, and what is worked out from it']!);
    assert.match(said(worked, 'angular')[0]!, /count\.current is changed in place, and something is computed from it/);
  });

  it('is said where no setter makes React show it', async () => {
    const ref = `import { useEffect, useRef, useState } from 'react';
function useRuns(): number {
  const runs = useRef(0);
  useEffect(() => { runs.current = runs.current + 1; });
  return runs.current;
}
export default function T() {
  const [n, setN] = useState(0);
  const runs = useRuns();
  return <button onClick={() => setN(n + 1)}>{n}, run {runs}</button>;
}
`;
    const result = await converted(ref);
    for (const target of ['vue', 'svelte'] as const) assert.match(said(result, target)[0]!, /^4: runs\.current is a ref that is shown, and no setter is called/, target);
    assert.match(said(result, 'angular')[0]!, /^4: runs\.current is changed in place, and something is computed from it/);
  });
});
