import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { dataMarkupOut } from '../../src/written/data-markup.js';
import { NO_PAGE } from '../readers/page.js';
import { sameAsReact } from './same-as-react.js';

const HEAD = `import * as React from 'react';
type Row = { id: number; name: string; note?: string };
const START: Row[] = [{ id: 1, name: 'one', note: 'first' }, { id: 2, name: 'two' }, { id: 3, name: 'three', note: 'last' }];
function Info({ n }: { n: number }) { const [k, setK] = React.useState(0); return <button onClick={() => setK(k + 1)}>info {n} {k}</button>; }
function Panel({ icon, children }: { icon?: React.ReactNode; children?: React.ReactNode }) { return <section>{icon ? <i>{icon}</i> : 'no icon'}{children}</section>; }
`;
const PAGE = (before: string, body: string, outside = ''): string => `${HEAD}${outside}
export default function T() {
  const [rows, setRows] = React.useState(START);
  const [tab, setTab] = React.useState('a');
  const [step, setStep] = React.useState(0);
  ${before}
  return <div>
    <button onClick={() => setRows(rows.slice(1))}>drop</button><button onClick={() => setTab(tab === 'a' ? 'b' : tab === 'b' ? 'c' : 'a')}>tab</button><button onClick={() => setStep((step + 1) % 3)}>step</button>
    ${body}
  </div>;
}
`;
const same = (name: string, before: string, body: string, outside?: string): void => {
  it(name, { skip: NO_PAGE }, () => sameAsReact(PAGE(before, body, outside), undefined, 24));
};

/** Data that holds markup names it, and the template draws what is named. */
describe('markup held in data', () => {
  const TABS = `const tabs = [
    { id: 'a', label: 'A', content: <p>
      first
      <b>of</b> {rows.length}
    </p> },
    { id: 'b', label: 'B', content: <Info n={rows.length} /> },
    { id: 'c', label: 'C', content: 'only a text' },
    { id: 'd', label: 'D' },
  ];`;
  same('a list of tabs, found by its id', TABS, `{tabs.map((x) => <button key={x.id} onClick={() => setTab(x.id)}>{x.label}</button>)}<main>{tabs.find((x) => x.id === tab)?.content}</main>`);
  same('all of them, one shown', TABS, `{tabs.map(({ id, content }) => <section key={id} hidden={id !== tab}>{content}</section>)}`);
  same('one held in a name, read where it is and where it is not', `${TABS} const current = tabs.find((x) => x.id === tab);`, `<main>{current && <h2>{current.label}</h2>}{current?.content ? <article>{current.content}</article> : <em>nothing</em>}</main>`);
  same('an object by key, with one for all others', `const views: Record<string, React.ReactNode> = { a: <p>a</p>, b: <Info n={rows.length} /> };`, `<main>{views[tab] ?? <em>none</em>}</main><aside>{views[tab] || views.a}</aside>`);
  same('an object of functions', `const views = { a: () => <p>a</p>, b: () => <Info n={rows.length} />, c: () => { const n = rows.length * 2; if (n > 4) return <b>{n}</b>; return null; } };`, `<main>{views[tab as 'a' | 'b' | 'c']()}</main>`);
  same('steps made once, with conditions in them', `const steps = React.useMemo(() => [{ title: 'One', body: rows.length > 2 && <p>one {rows.length}</p> }, { title: 'Two', body: rows.length > 2 ? <Info n={2} /> : 'few' }, { title: 'Three', body: <><b>3</b><i>!</i></> }], [rows]);
  const { title, body } = steps[step]!;`, `<h2>{title}</h2>{body}{body && <hr />}`);
  same('the columns of a table', `const columns = [{ key: 'name', header: <b>Name</b>, cell: (r: Row) => <b>{r.name}</b> }, { key: 'note', header: 'Note', cell: (r: Row) => r.note ?? '-' }, { key: 'info', header: 'Info', cell: (r: Row, i: number) => (r.note ? <Info n={i} /> : null) }];`,
    `<table><thead><tr>{columns.map((c) => <th key={c.key}>{c.header}</th>)}</tr></thead><tbody>{rows.map((r, i) => <tr key={r.id}>{columns.map((c) => <td key={c.key}>{c.cell(r, i)}</td>)}</tr>)}</tbody></table>`);
  same('columns and views outside the component', '', `<table><tbody>{rows.map((r) => <tr key={r.id}>{COLUMNS.map((c) => <td key={c.key}>{c.cell(r)}</td>)}</tr>)}</tbody></table>{VIEWS[step]!.body}`,
    `const COLUMNS = [{ key: 'name', cell: (r: Row) => <b>{r.name}</b> }, { key: 'note', cell: (r: Row) => r.note ?? '-' }];
const VIEWS = [{ body: <p>one</p> }, { body: <Info n={7} /> }, { body: null }];`);
  same('a list of elements, one picked', `const pages = [<p>one</p>, <Info n={rows.length} />, <><i>3</i>{rows.length}</>];`, `<main>{pages[step]}</main><aside>{pages.at(-1)}</aside>`);
  same('the same component in two places of one slot keeps its state', `const views: Record<string, React.ReactNode> = { a: <Info n={1} />, b: <Info n={rows.length} /> };`, `<main>{views[tab]}</main>`);
  same('entries, a filter, a slice', `const views = { a: <p>a</p>, b: <Info n={rows.length} />, c: null };
  const shown = Object.entries(views).filter(([key]) => key !== tab);`, `<ul>{shown.map(([key, view]) => <li key={key}>{key} {view}</li>)}</ul>{Object.values(views).slice(0, step).map((v, i) => <span key={i}>{v}</span>)}`);
  same('handed on to a component', `const items = [{ id: 'a', icon: <b>i</b> }, { id: 'b', icon: rows.length > 2 ? <Info n={3} /> : undefined }];`, `{items.map((x) => <Panel key={x.id} icon={x.icon}>{x.id}</Panel>)}`);
  same('a choice between two', `const on = tab === 'a'; const tabs = [{ content: <p>a</p> }, { content: <Info n={rows.length} /> }]; const shown = on ? tabs[0]!.content : tabs[1]!.content;`, `<main>{shown}</main>{on ? tabs[1]!.content : <em>off</em>}`);

  const unchanged = (body: string): void => {
    const code = `import * as React from 'react';\nexport function T({ on, n }: { on: boolean; n: number }) { ${body} }\n`;
    const node = { file: 'T.tsx', rel: 'T.tsx', code } as unknown as Parameters<typeof dataMarkupOut>[0][number];
    assert.equal(dataMarkupOut([node], { rewritten: new Map() } as unknown as Parameters<typeof dataMarkupOut>[1]), null);
  };
  it('data something else reads stays as it is', () => {
    unchanged(`const a = [{ x: <p /> }]; return <List items={a} />;`);
    unchanged(`const a = [{ x: <p /> }]; return <p>{draw(a[0].x)}</p>;`);
    unchanged(`const a = [{ x: <p /> }]; return <p>{a[0].x.props.id}</p>;`);
    unchanged(`const a = [{ x: <p /> }]; a.push({ x: <i /> }); return <p>{a[0].x}</p>;`);
    unchanged(`const a = [{ x: <p /> }]; return <p>{a[0].x === a[1].x ? 'same' : ''}</p>;`);
    unchanged(`const a = [{ x: <p /> }]; const b = [...a]; return <p>{b[0].x}</p>;`);
    unchanged(`const a = { x: <p />, get y() { return <i />; } }; return <p>{a.y}</p>;`);
    unchanged(`const a = [{ x: <p title="t" /> }]; return <a title={a[0].x}>t</a>;`);
  });
  it('data that is made once from something it does not say stays as it is', () => {
    unchanged(`const a = React.useMemo(() => [{ x: <p>{n}</p> }], []); return <p>{a[0].x}</p>;`);
    unchanged(`const a = React.useMemo(() => [{ x: <p>{n}</p> }], [on]); return <p>{a[0].x}</p>;`);
  });
});
