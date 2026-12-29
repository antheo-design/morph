import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { NO_PAGE } from '../readers/page.js';
import { besideReact } from './beside.js';

/** `&nbsp;` is text: alone in a cell, at an edge, between two elements, given to a component. Wider spaces are too. */
describe('a no-break space', () => {
  it('stays where React draws it', { skip: NO_PAGE }, async () => {
    const made = await besideReact({ 'T.tsx': `import { useState, type ReactNode } from 'react';
function Cell({ children }: { children?: ReactNode }) { return <span className="c">{children}</span>; }
export default function T() {
  const [n, setN] = useState(0);
  return (
    <div>
      <table><tbody><tr><td>&nbsp;</td><td>&nbsp;{n}&nbsp;</td><td>{'\\u00a0'}</td></tr></tbody></table>
      <Cell>&nbsp;</Cell><Cell>{n > 0 ? <b>x</b> : <>&nbsp;</>}</Cell>
      <p><b>a</b>&nbsp;<i>b</i> <u>c</u></p>
      <p>{n > 0 && <b>on</b>}&nbsp;{n > 1 && <b>two</b>}</p>
      <p>&nbsp; price &nbsp;</p>
      <p>&emsp;</p><p>a&emsp;&emsp;b</p><p>&ensp;<b>x</b></p><p>{n}&thinsp;{n}</p><p><>&emsp;end&emsp;</></p>
      <button onClick={() => setN(n + 1)}>&nbsp;{n}</button>
    </div>
  );
}
` }, 'T.tsx', { actions: 4 });
    for (const files of Object.values(made)) assert.match(Object.values(files).join('\n'), /<td\s*>&nbsp;<\/td/);
  });
});
