import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { NO_PAGE } from '../readers/page.js';
import { converted, sameAsReact } from './same-as-react.js';

const HEAD = "import * as React from 'react';\n";
const BOX = `function Box({ label, tone = 'plain', onPick }: { label: string; tone?: string; onPick?: () => void }) {
  const [n, setN] = React.useState(0);
  return <button data-tone={tone} onClick={() => { setN(n + 1); onPick?.(); }}>{label} {n}</button>;
}
`;

/** The same kind of element under both sides of a condition is one element to React: it keeps its state, text and focus. */
describe('what React keeps in its place when a condition changes', () => {
  it('a component keeps its state, and a prop one side leaves out has its default', { skip: NO_PAGE }, () =>
    sameAsReact(`${HEAD}${BOX}
export default function T() {
  const [on, setOn] = React.useState(false);
  const [picks, setPicks] = React.useState(0);
  return <div><button onClick={() => setOn(!on)}>flip</button>{on ? <Box label="on" tone="loud" /> : <Box label="off" onPick={() => setPicks(picks + 1)} />}<p>{picks}</p></div>;
}
`, undefined, 24));

  it('a field keeps what was typed, a button its place, whatever stands around them', { skip: NO_PAGE }, () =>
    sameAsReact(`${HEAD}
export default function T() {
  const [step, setStep] = React.useState(0);
  const [text, setText] = React.useState('');
  return <form onSubmit={(e) => e.preventDefault()}>
    {step === 0 ? <button type="button" className="a" onClick={() => setStep(1)}>one</button> : step === 1 ? <button type="button" onClick={() => setStep(2)}>two <b>{step}</b></button> : <button type="button" title="back" onClick={() => setStep(0)}>three</button>}
    {step > 0 ? <label className="big"><i>Now</i><input type="text" aria-label="free" /></label> : <label><input type="text" aria-label="x" /><input type="text" aria-label="free" /></label>}
    {step === 1 ? <input type="password" value={text} onChange={(e) => setText(e.target.value)} /> : <input type="text" disabled={step > 1} value={text} onChange={(e) => setText(e.target.value)} />}
    <p>{text}</p>
  </form>;
}
`, undefined, 24));

  it('a returned view that comes before another is the same root', { skip: NO_PAGE }, () =>
    sameAsReact(`${HEAD}${BOX}
export default function T() {
  const [who, setWho] = React.useState<{ name: string } | null>(null);
  if (!who) return <section><Box label="nobody" /><button onClick={() => setWho({ name: 'Ada' })}>in</button></section>;
  return <section title={who.name}><Box label={who.name} /><button onClick={() => setWho(null)}>out</button></section>;
}
`, undefined, 24));

  it('parts with keys of their own, of two kinds, or with nothing to lose stay apart', async () => {
    const { targets } = await converted(`${HEAD}${BOX}
export default function T({ on }: { on: boolean }) {
  return <div>{on ? <Box key="a" label="on" /> : <Box key="b" label="off" />}{on ? <button>a</button> : <a href="#x">b</a>}{on ? <p>yes</p> : <p>no</p>}</div>;
}
`);
    const [vue] = targets;
    const view = vue!.files.find((f) => f.path === 'T.vue')!.contents;
    assert.equal(view.match(/<Box/g)?.length, 2, view);
    assert.match(view, /<p v-if="on">yes<\/p>/);
    for (const x of targets) assert.deepEqual(x.diagnostics.filter((d) => d.severity !== 'info'), [], x.target);
  });
});

describe('a prop given undefined has its default', () => {
  const TAG = `const TONES = ['plain', 'loud'];
const first = () => TONES[0]!;
function Tag({ tone = first(), n = TONES.length, note = 'none' }: { tone?: string; n?: number; note?: string | null }) {
  return <button data-tone={tone} data-note={String(note)}>{n + 1}</button>;
}
`;
  const USE = `
export default function T() {
  const [on, setOn] = React.useState(false);
  const given: { tone?: string; note?: string | null } = on ? { tone: 'q' } : { note: null };
  return <div><button onClick={() => setOn(!on)}>flip</button><Tag tone={on ? 'x' : undefined} n={on ? undefined : 4} note={given.note} /><Tag tone={given.tone} note={undefined} /></div>;
}
`;
  it('in a component written into its parent', { skip: NO_PAGE }, () => sameAsReact(HEAD + TAG + USE));
  it('in one with a file of its own', { skip: NO_PAGE }, () => sameAsReact(HEAD + TAG.replace('  return', "  const [k, setK] = React.useState(0);\n  return").replace('<button data-tone', '<button onClick={() => setK(k + 1)} data-tone').replace('{n + 1}', '{n + k}') + USE, undefined, 16));
});
