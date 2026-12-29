import { test } from 'node:test';
import assert from 'node:assert/strict';
import { needsKit } from '../native.js';
import { tempProject } from '../helpers.js';
import { converted, misread, standBeside } from './side-by-side.js';
import { needsPage } from './web-page.js';

/** The comparison has to be able to fail: the output is changed by hand, and each change must be found where it shows. */

const needs = 'skip' in needsKit ? needsKit : needsPage;
const SOURCE = `import { useState } from 'react';
export function Counter({ onCount }: { onCount?: (n: number) => void }) {
  const [n, setN] = useState(0);
  const [text, setText] = useState('');
  return (
    <div>
      <h2>Tickets for {n}</h2>
      <button aria-pressed={n > 0} onClick={() => { setN(n + 1); onCount?.(n + 1); }}>One more</button>
      <input aria-label="Name" value={text} onChange={(e) => setText(e.target.value)} />
      <a href="https://example.com/help">Help</a>
      {n > 1 && <p>Bring {text || 'everyone'}</p>}
    </div>
  );
}
`;

/** What the comparison says when the output is changed like this, and nothing when it finds nothing. */
async function found(change: (code: string) => string): Promise<string | null> {
  const project = tempProject({ 'counter.tsx': SOURCE });
  try {
    const file = project.file('counter.tsx');
    const target = await converted(file);
    const changed = target.files.map((f) => (f.path === 'counter.tsx' ? { ...f, contents: change(f.contents) } : f));
    assert.ok(String(change) === String(same) || changed.some((f, i) => f.contents !== target.files[i]?.contents), `nothing was changed in\n${target.files.map((f) => f.contents).join('\n')}`);
    const app = await standBeside(file, { ...target, files: changed }, { component: 'Counter', spies: ['onCount'] });
    await app.press('One more');
    await app.type('Name', 'Ada');
    await app.press('One more');
    await app.press('Help');
    await app.done();
    return null;
  } catch (error) {
    return (error as Error).message.split('\n')[0] ?? '';
  } finally {
    project.remove();
  }
}
const same = (code: string): string => code;

test('the output as it was written is the same as the page all the way', needs, async () => {
  assert.equal(await found(same), null);
});

test('other words, a missing part and another order are found at the step that shows them', needs, async () => {
  assert.match((await found((code) => code.replace('Tickets for', 'Ticket for'))) ?? '', /^as it first stands: the phone says "Ticket for 0" where the page says "Tickets for 0/);
  assert.match((await found((code) => code.replace('n > 1 &&', 'n > 9 &&'))) ?? '', /^after a press on One more: the phone leaves out "Bring Ada"/);
  assert.match((await found((code) => code.replace('Bring ', 'Bring'))) ?? '', /the phone says "BringAda"/);
});

test('a control with another state, another call and another link are found', needs, async () => {
  assert.match((await found((code) => code.replace('aria-selected={n > 0}', 'aria-selected={n > 1}'))) ?? '', /^after a press on One more: where the page has button "Onemore" selected=true, the phone has button "Onemore" selected=false/);
  assert.match((await found((code) => code.replace('aria-label="Name"', 'aria-label="First name"'))) ?? '', /^as it first stands: where the page has textbox "Name"/);
  assert.match((await found((code) => code.replace('onCount?.(n + 1)', 'onCount?.(n)'))) ?? '', /^the calls differ, after a press on One more/);
  assert.match((await found((code) => code.replace('example.com/help', 'example.com/halp'))) ?? '', /^the links opened differ, after a press on Help/);
});

test('white space inside a line has to be the same, between two boxes it is layout', () => {
  assert.equal(misread('One\n Two  three', ['One', 'Two  three']), null);
  assert.match(misread('One two', ['Onetwo']) ?? '', /the phone says "Onetwo" where the page says "One two"/);
  assert.match(misread('One two', ['One']) ?? '', /leaves out "two"/);
});
