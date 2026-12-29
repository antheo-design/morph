import { describe, it } from 'node:test';
import { NO_PAGE } from '../readers/page.js';
import { sameAsReact } from './same-as-react.js';

const HEAD = `import * as React from 'react';
type Row = { id: number; name: string; note?: string };
const START: Row[] = [{ id: 1, name: 'one', note: 'first' }, { id: 2, name: 'two' }, { id: 3, name: 'three', note: 'last' }];
function Cell({ label }: { label: string }) { const [n, setN] = React.useState(0); return <button onClick={() => setN(n + 1)}>{label} {n}</button>; }
`;
const PAGE = (body: string): string => `${HEAD}
export default function T() {
  const [rows, setRows] = React.useState(START);
  const [open, setOpen] = React.useState(false);
  return <div>
    <button onClick={() => setRows([...rows].reverse())}>turn</button><button onClick={() => setRows(rows.slice(1))}>drop</button><button onClick={() => setOpen(!open)}>open</button>
    ${body}
  </div>;
}
`;

/** A list of elements that is written out is its elements, one after another. */
describe('lists of elements', () => {
  it('a row that gives several, some under a condition', { skip: NO_PAGE }, () =>
    sameAsReact(PAGE(`<table><tbody>{rows.map((r, i) => {
      const cells = [<td key="n">{r.name}</td>, <td key="i"><Cell label={'c' + i} /></td>];
      return [<tr key={r.id}>{cells}</tr>, ...(open && r.note ? [<tr key={r.id + '-note'}><td colSpan={2}>{r.note}</td></tr>] : [])];
    })}</tbody></table>`), undefined, 24));

  it('elements with state in a row, each with its key, or with none that says anything', { skip: NO_PAGE }, () =>
    sameAsReact(PAGE(`<p>{rows.map((r) => [<Cell key={r.id} label={r.name} />, <Cell key="x" label="same" />, r.note && <Cell key={'n' + r.id} label={r.note} />])}</p>`), undefined, 24));

  it('a list held in a name, with more around it', { skip: NO_PAGE }, () =>
    sameAsReact(`${HEAD}
export default function T() {
  const [rows, setRows] = React.useState(START);
  const [open, setOpen] = React.useState(false);
  const items = rows.map((r) => <li key={r.id}><Cell label={r.name} /></li>);
  const all = [<li key="first">first</li>, ...items, ...(open ? [<li key="open">open</li>] : []), 'end', open && <b key="b">!</b>];
  return <div><button onClick={() => setRows([...rows].reverse())}>turn</button><button onClick={() => setOpen(!open)}>open</button><ul>{all}</ul></div>;
}
`, undefined, 24));
});
