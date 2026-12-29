import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { compile } from '../../src/index.js';
import { tempProject } from '../helpers.js';
import { plainly, playAngular } from '../readers/angular/beside.js';
import { NO_PAGE } from '../readers/page.js';
import { firstDifference, load, play } from '../readers/side-by-side.js';

/** A component that hands the rest of its props to another component: Angular has no spreading, and nothing may be lost on the way. */
async function both(code: string): Promise<string> {
  const project = tempProject({ 'T.tsx': code });
  let files: Record<string, string>;
  try {
    const { targets } = await compile(project.file('T.tsx'), { targets: ['angular'] });
    const loud = targets[0]!.diagnostics.filter((d) => d.severity !== 'info').map((d) => `${d.code}: ${d.message}`);
    files = Object.fromEntries(targets[0]!.files.map((f) => [f.path, f.contents]));
    assert.deepEqual(loud, [], files['t.ts']);
  } finally {
    project.remove();
  }
  const inReact = plainly(await play((await load(code, 'T.tsx', null)).default, {}, 24));
  const apart = firstDifference(inReact, plainly(await playAngular({ files, main: 't.ts', props: {}, actions: 24 })));
  assert.equal(apart, null, `${JSON.stringify(apart, null, 1)}\n${files['t.ts']}`);
  return files['t.ts']!;
}

const HEAD = "import * as React from 'react';\n";
const INPUT = `function Input({ className, type = 'text', ...props }: React.ComponentProps<'input'>) {
  return <input type={type} data-slot="input" className={className} {...props} />;
}
`;
const BUTTON = `function Button({ className, variant = 'plain', size = 'md', ...props }: React.ComponentProps<'button'> & { variant?: 'plain' | 'ghost' | null; size?: 'sm' | 'md' }) {
  return <button data-variant={String(variant)} data-size={size} className={className} {...props} />;
}
`;

describe('Angular: rest props handed on to another component', () => {
  it('attributes, listeners and names of the element reach it', { skip: NO_PAGE }, async () => {
    const out = await both(`${HEAD}${INPUT}
function Field({ className, ...props }: React.ComponentProps<'input'>) {
  return <Input data-slot="field" className={['f', className].join(' ')} {...props} />;
}
export default function T() {
  const [v, setV] = React.useState('');
  const [n, setN] = React.useState(0);
  return <div><Field aria-label={'Name ' + n} data-n={n} title="t" placeholder="Type" className="c" value={v} disabled={n > 3} onChange={(e) => setV(e.target.value)} onFocus={() => setN((x) => x + 1)} /><Field /><p>{v} {n}</p></div>;
}
`);
    assert.match(out, /\[restProps\]="\{ 'data-slot': 'field', \.\.\.restProps\(\) \}"/);
  });

  it("the inner component's own props go on, and its defaults hold", { skip: NO_PAGE }, () =>
    both(`${HEAD}${BUTTON}
function Action({ className, ...props }: React.ComponentProps<typeof Button>) {
  return <Button className={'a ' + className} {...props} />;
}
export default function T() {
  const [n, setN] = React.useState(0);
  return <div><Action variant={n % 2 ? 'ghost' : 'plain'} onClick={() => setN(n + 1)}>{n}</Action><Action size={n > 1 ? 'sm' : undefined} data-x="1">b</Action><Action variant={null}>c</Action></div>;
}
`).then(() => undefined));

  it('an attribute before the rest props stands where a parent gives nothing, and one after them always', { skip: NO_PAGE }, () =>
    both(`${HEAD}${BUTTON}
function Next({ className, ...props }: React.ComponentProps<typeof Button>) {
  return <Button aria-label="Next" size="sm" variant="ghost" {...props} title="fixed" data-kind="next" className={className} />;
}
export default function T() {
  const [n, setN] = React.useState(0);
  return <div><Next onClick={() => setN(n + 1)}>{n}</Next><Next size="md" variant={n % 2 ? null : 'plain'} title="mine" data-kind="other" aria-label={'Go ' + n}>x</Next></div>;
}
`).then(() => undefined));

  it('through more than one component, and into the branch that is shown', { skip: NO_PAGE }, () =>
    both(`${HEAD}${BUTTON}
function Middle({ quiet, ...props }: React.ComponentProps<typeof Button> & { quiet?: boolean }) {
  return quiet ? <Button data-quiet="" {...props} /> : <Button {...props} />;
}
function Outer(props: React.ComponentProps<typeof Middle>) {
  const { className, ...rest } = props;
  return <Middle className={'o ' + (className ?? '')} {...rest} />;
}
export default function T() {
  const [n, setN] = React.useState(0);
  return <div><Outer quiet aria-pressed={n % 2 === 1} data-on={n % 2 === 0} variant="ghost" onClick={() => setN(n + 1)}>{n}</Outer><Outer spellCheck={false}>b</Outer></div>;
}
`).then(() => undefined));

  it('a value of the body with the name of an attribute does not hide it', { skip: NO_PAGE }, () =>
    both(`${HEAD}
function Counter({ className, ...props }: React.ComponentProps<'button'>) {
  const [value, setValue] = React.useState(0);
  return <div><button className={className} {...props} /><i onClick={() => setValue(value + 1)}>{value}</i><b role="button" onClick={() => setValue(value + 2)}>more</b></div>;
}
export default function T() {
  const [n, setN] = React.useState(0);
  return <div><Counter value={'v' + n} title="t" onClick={() => setN(n + 1)}>x</Counter></div>;
}
`).then(() => undefined));
});
