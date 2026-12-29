import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { NO_PAGE } from '../readers/page.js';
import { besideReact } from './beside.js';

/** The value of a select or a textarea is a property: written as an attribute of the markup it would show nothing. */
describe('literal values of selects and textareas', () => {
  it('start the field, and a reset goes back to them', { skip: NO_PAGE }, async () => {
    const made = await besideReact({ 'T.tsx': `import { useState } from 'react';
export default function T() {
  const [n, setN] = useState(0);
  return (
    <form onSubmit={(e) => { e.preventDefault(); e.currentTarget.reset(); setN(n + 1); }}>
      <select defaultValue="b"><option value="a">A</option><option value="b">B</option></select>
      <p>{n}</p>
      <select defaultValue={'2'}><option>1</option><option>2</option></select>
      <textarea defaultValue="note" />
      <input defaultValue="name" />
      <button type="submit">send</button>
    </form>
  );
}
` }, 'T.tsx', { actions: 14 });
    assert.match(Object.values(made.angular!).join('\n'), /<textarea \[defaultValue\]="'note'"><\/textarea>\s*<input value="name">/);
  });

  it('stand in a row of fields that never change', { skip: NO_PAGE }, async () => {
    await besideReact({ 'T.tsx': `export default function T() {
  return (
    <form>
      <input name="a" defaultValue="one" />
      <input name="b" type="checkbox" defaultChecked />
      <textarea name="c" defaultValue="two" />
      <select name="d" defaultValue="y"><option value="x">X</option><option value="y">Y</option></select>
      <input name="e" type="radio" defaultChecked />
      <textarea name="f" defaultValue={\`three\`} />
    </form>
  );
}
` }, 'T.tsx', { actions: 8 });
  });

  it('hold it where React does, and show in one that is not edited', { skip: NO_PAGE }, async () => {
    await besideReact({ 'T.tsx': `import { useState } from 'react';
export default function T() {
  const [wanted, setWanted] = useState('');
  return (
    <div>
      <select value="b" onChange={(e) => setWanted(e.target.value)}><option value="a">A</option><option value="b">B</option></select>
      <textarea value="fixed" onChange={(e) => setWanted(e.target.value)} />
      <p>{wanted}</p>
    </div>
  );
}
` }, 'T.tsx', { actions: 8 });
    await besideReact({ 'T.tsx': `export default function T() {
  return (
    <div>
      <select value="b" disabled><option value="a">A</option><option value="b">B</option></select>
      <textarea value="read this" readOnly />
    </div>
  );
}
` }, 'T.tsx', { actions: 0 });
  });
});
