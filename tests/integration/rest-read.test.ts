import { describe, it } from 'node:test';
import type { WebTarget } from '../../src/types.js';
import { sameAsReact } from './same-as-react.js';

/** `{ label, ...props }`, where code reads the rest as well as handing it on: in React it holds every prop the parent wrote. */
const H = `import { useId, useMemo, useState, type ComponentPropsWithoutRef } from 'react';
type Input = { label?: string } & ComponentPropsWithoutRef<'input'>;
`;
const c = (name: string, code: string, targets?: WebTarget[]): void => { it(name, () => sameAsReact(`${H}\n${code}`, targets, 12)); };

describe('the rest of the props, read by code', () => {
  c('one prop of it', `function Field({ label, ...props }: Input) { const wide = props.type === 'email'; return <label className={wide ? 'wide' : 'narrow'}>{label}<input {...props} /></label>; }
export default function T() { const [mail, setMail] = useState(false); return <div><Field label="a" type={mail ? 'email' : 'text'} placeholder="Name" /><button onClick={() => setMail(!mail)}>kind</button></div>; }`);
  c('a prop called attrs', `function Field({ label, ...attrs }: Input) { return <p title={attrs.title}>{label}<input {...attrs} /></p>; }
export default function T() { return <Field label="a" title="t" name="n" />; }`);
  // (Angular refuses it: its inputs are declared one by one, and nothing names the ones that are left)
  c('all but the class', `function Field({ label, ...props }: Input) { const rest = useMemo(() => { const { className: _, ...others } = props; return others; }, [props]); return <p className={props.className}>{label}<input {...rest} /></p>; }
export default function T() { const [n, setN] = useState(0); return <div><Field label="a" className="big" placeholder={'Name ' + n} /><button onClick={() => setN(n + 1)}>more</button></div>; }`, ['vue', 'svelte']);
  c('an id, or one of its own', `function Field({ label, ...props }: Input) { const own = useId(); const id = props.id ?? own; return <p><label htmlFor={props.id ? id : undefined}>{label}</label><input {...props} data-own={props.id ? 'no' : 'yes'} /></p>; }
export default function T() { return <div><Field label="a" id="mail" /><Field label="b" /></div>; }`);
  c('whether it is disabled', `function Press({ tone, ...props }: { tone: string } & ComponentPropsWithoutRef<'button'>) { return <button {...props} className={tone + (props.disabled ? ' off' : '')}>{props.disabled ? 'no' : 'yes'}</button>; }
export default function T() { const [off, setOff] = useState(false); return <div><Press tone="a" disabled={off} /><Press tone="b" disabled /><Press tone="c" onClick={() => setOff(!off)} /></div>; }`);
});

const BUTTON = `import { useState, type ComponentPropsWithoutRef } from 'react';
type Press = ComponentPropsWithoutRef<'button'>;
`;
const press = (name: string, inside: string, given = 'onClick={() => setM(m + 1)}'): void => {
  it(name, () => sameAsReact(`${BUTTON}
${inside}
export default function T() { const [m, setM] = useState(0); return <div><Guard title="t" ${given}>{m}</Guard><Guard>none</Guard></div>; }`, undefined, 12));
};

describe('a handler beside a spread of the rest: React keeps the last one', () => {
  press('its own after it', 'function Guard({ children, ...props }: Press) { const [n, setN] = useState(0); return <button {...props} onClick={() => setN(n + 1)}>{children} {n}</button>; }');
  press('its own before it', 'function Guard({ children, ...props }: Press) { const [n, setN] = useState(0); return <button onClick={() => setN(n + 1)} {...props}>{children} {n}</button>; }');
  press('its own, which calls the one it was given', 'function Guard({ children, ...props }: Press) { const [n, setN] = useState(0); return <button {...props} onClick={(e) => { setN(n + 1); if (n % 2) props.onClick?.(e); }}>{children} {n}</button>; }');
  press('the given one taken out', 'function Guard({ children, onClick, ...props }: Press) { const [n, setN] = useState(0); return <button {...props} onClick={(e) => { onClick?.(e); setN(n + 1); }}>{children} {n}</button>; }');
});

describe('a handler, or one of its own', () => {
  const H2 = "import { useState, type MouseEvent } from 'react';\ntype Props = { onPick?: (event: MouseEvent<HTMLButtonElement>) => void };\n";
  const T2 = "export default function T() { const [m, setM] = useState('-'); return <div><Guard onPick={(e) => setM(m + e.type)} /><Guard /><p>{m}</p></div>; }";
  for (const [name, handler] of [['with ??', 'onPick ?? (() => setN(n + 1))'], ['with ||', 'onPick || ((e) => setN(n + e.type.length))'], ['with a condition', 'onPick ? onPick : () => setN(n + 1)'], ['with an event it reads', 'onPick ?? ((e) => setN(n + e.currentTarget.tagName.length))'], ['with an event it reads, under a condition', 'n < 1 && onPick ? onPick : (e) => setN(n + e.currentTarget.tagName.length)'], ['under a test', 'n < 1 ? onPick : undefined'], ['called by its own', '(e) => { if (onPick) onPick(e); else setN(n + 1); }']] as const) {
    it(name, () => sameAsReact(`${H2}function Guard({ onPick }: Props) { const [n, setN] = useState(0); return <button onClick={${handler}} onDoubleClick={() => setN(0)}>{n}</button>; }\n${T2}`, undefined, 12));
  }
});
