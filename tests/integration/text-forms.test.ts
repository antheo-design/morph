import { describe, it } from 'node:test';
import { NO_PAGE } from '../readers/page.js';
import { sameAsReact } from './same-as-react.js';

const PAGE = (before: string, body: string): string => `import * as React from 'react';
function Side({ on, label }: { on: boolean; label?: string | false }) { return <i>{on}{label}</i>; }
export default function T() {
  const [n, setN] = React.useState(0);
  const [names, setNames] = React.useState(['one', 'two', 'three']);
  ${before}
  return <div><button onClick={() => setN((n + 1) % 4)}>next</button><button onClick={() => setNames(names.slice(1))}>drop</button>${body}</div>;
}
`;

/** React shows nothing for true and false, and the members of a list one after another. */
describe('values drawn as text', () => {
  it('a value that may be false, held in a name, in data and in a prop', { skip: NO_PAGE }, () =>
    sameAsReact(PAGE(`const flag = n > 1; const more = n > 1 && 'more'; const rows: { body: string | false; on?: boolean }[] = [{ body: 'x' }, { body: false }, { body: more, on: flag }];`,
      `<p>{flag}</p><p>{more}!</p><p>{rows[n]?.body}</p><p>{rows[(n + 1) % 3]!.on}</p>{rows.map((r, i) => <b key={i}>{r.body}</b>)}<Side on={flag} label={more} />`), undefined, 16));
  it('lists of text', { skip: NO_PAGE }, () =>
    sameAsReact(PAGE(`const parts = ['a', 'b', n > 1 ? 'c' : 'd']; const some = ['a', n > 1 && 'b', n]; const maybe = n > 1 ? names : undefined;`,
      `<p>{names}</p><p>{parts}</p><p>{names.slice(1)}</p><p>{some}</p><p>{maybe}</p><p>{names.map((x) => x.toUpperCase())}</p>`), undefined, 16));
});
