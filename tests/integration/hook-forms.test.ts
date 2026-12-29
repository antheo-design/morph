import { describe, it } from 'node:test';
import { NO_PAGE } from '../readers/page.js';
import { sameAsReact } from './same-as-react.js';

const HEAD = "import { createContext, useContext, useEffect, useLayoutEffect, useReducer, useRef, useState, type ReactNode } from 'react';\n";
const box = (knob: string, more = ''): string => `${HEAD}type Held = { on: boolean; flip: () => void };
const Ctx = createContext<Held | null>(null);
${more}function Box({ children }: { children: ReactNode }) {
  const [on, setOn] = useState(false);
  return <Ctx.Provider value={{ on, flip: () => setOn(!on) }}><div>{children}</div></Ctx.Provider>;
}
function Knob() {
  ${knob}
}
export default function T() { return <Box><Knob /></Box>; }
`;
const machine = (reduce: string, take = 'reduce', start = "{ name: 'idle' }"): string => `${HEAD}type State = { name: 'idle' } | { name: 'running'; left: number };
type Event = { type: 'start'; seconds: number } | { type: 'tick' };
${reduce}
export default function T() {
  const [state, send] = useReducer(${take}, ${start});
  return <div><p>{state.name === 'running' ? state.left : 'ready'}</p><button onClick={() => send({ type: 'start', seconds: 3 })}>start</button><button onClick={() => send({ type: 'tick' })}>tick</button></div>;
}
`;
const STEP = "event.type === 'start' ? { name: 'running', left: event.seconds } : state.name === 'running' ? { ...state, left: state.left - 1 } : state";

/** Ways of writing the hooks of React that say less, or more, than the plain one. */
const FORMS: Record<string, string> = {
  'a setter without its value': `${HEAD}export default function T() {
  const lines = useRef<string[]>([]);
  const [, force] = useState(0);
  return <div><button onClick={() => { lines.current.push('a'); force((n) => n + 1); }}>{lines.current.length} lines</button>{lines.current.map((l, i) => <i key={i}>{l}</i>)}</div>;
}
`,
  'a setter whose value has the name of another one': `${HEAD}export default function T() {
  const seen = useRef(0);
  const [, setTick] = useState({});
  const tick = () => { seen.current += 1; setTick({}); };
  return <button onClick={tick}>{seen.current}</button>;
}
`,
  'a reducer without its value': `${HEAD}export default function T() {
  const lines = useRef<string[]>([]);
  const [, bump] = useReducer((x: number) => x + 1, 0);
  const write = (s: string) => { lines.current.push(s); bump(); };
  return <div><button onClick={() => write('a')}>a</button><button onClick={() => write('b')}>b</button><p>{lines.current.join(' ')}</p></div>;
}
`,
  'code that waits for the next render': `${HEAD}export default function T({ onLog }: { onLog: (s: string) => void }) {
  const [, draw] = useState(0);
  const jobs = useRef<(() => void)[]>([]);
  useLayoutEffect(() => { for (const job of jobs.current.splice(0)) job(); });
  return <button onClick={() => { jobs.current.push(() => onLog('drawn')); draw((x) => x + 1); onLog('asked'); }}>go</button>;
}
`,
  'code after every render, whichever state is new': `${HEAD}export default function T({ onLog }: { onLog: (s: string) => void }) {
  const [a, setA] = useState(0);
  const [b, setB] = useState(0);
  const drawn = useRef(0);
  useEffect(() => { drawn.current += 1; onLog('drawn ' + drawn.current); });
  return <div><button onClick={() => setA(a + 1)}>a {a}</button><button onClick={() => setB(b + 1)}>b {b}</button></div>;
}
`,
  'code after every render, in a component that is given markup': `${HEAD}import type { ReactElement } from 'react';
function Panel({ part, onLog, n, icon }: { part: (panel: ReactElement) => ReactNode; onLog: (s: string) => void; n: number; icon?: ReactNode }) {
  const [a, setA] = useState(0);
  useEffect(() => { onLog('drawn'); });
  return <>{icon}{part(<button onClick={() => setA(a + 1)}>a {a} of {n}</button>)}</>;
}
export default function T({ onLog }: { onLog: (s: string) => void }) {
  return <Panel n={3} onLog={onLog} icon={<i>i</i>} part={(panel) => <p>{panel}</p>} />;
}
`,
  'a ref changed later, and drawn again': `${HEAD}export default function T() {
  const n = useRef(0);
  const [, force] = useState(0);
  return <div><button onClick={() => { void Promise.resolve().then(() => { n.current += 1; force((x) => x + 1); }); }}>later</button><p>{n.current}</p></div>;
}
`,
  'a ref shown beside a state only a listener reads': `${HEAD}export default function T() {
  const [n, setN] = useState(0);
  const lines = useRef<number[]>([]);
  return <div><button onClick={() => { lines.current.push(n); setN(n + 1); }}>add</button><p>{lines.current.join(' ')}</p></div>;
}
`,
  'a reducer that is sent nothing': `${HEAD}const toggle = (on: boolean) => !on;
export default function T() {
  const [on, flip] = useReducer(toggle, false);
  return <button aria-pressed={on} onClick={flip}>{on ? 'on' : 'off'}</button>;
}
`,
  'a reducer that may be sent something': `${HEAD}function add(n: number, by?: number) { return n + (by ?? 1); }
export default function T() {
  const [n, more] = useReducer(add, 0);
  return <div><button onClick={() => more()}>one</button><button onClick={() => more(5)}>five</button><p>{n}</p></div>;
}
`,
  'a reducer by name that starts as one of its states': machine(`const reduce = (state: State, event: Event): State => ${STEP};`),
  'a reducer function by name': machine(`function reduce(state: State, event: Event): State { return ${STEP}; }`),
  'a reducer whose start is written by another name': machine(`const start: State = { name: 'idle' };\nconst reduce = (state: State, event: Event): State => ${STEP};`, 'reduce', 'start'),
  'a context said to be there': box("const held = useContext(Ctx)!;\n  return <button onClick={() => held.flip()}>{held.on ? 'on' : 'off'}</button>;"),
  'one said to be there and taken apart': box("const { on, flip } = useContext(Ctx)!;\n  return <button onClick={flip}>{on ? 'on' : 'off'}</button>;"),
  'one said to be there and read at once': box("const on = useContext(Ctx)!.on;\n  const held = useContext(Ctx) as Held;\n  return <button onClick={held.flip}>{on ? 'on' : 'off'}</button>;"),
  'one a component in one expression reads': box('return <Lamp />;', 'const Lamp = () => <button onClick={useContext(Ctx)!.flip}>{useContext(Ctx)!.on ? "on" : "off"}</button>;\n'),
  'one given by a hook in one expression, with its fallback': box("const held = useHeld();\n  return <button onClick={() => held.flip()}>{held.on ? 'on' : 'off'}</button>;", 'const useHeld = () => useContext(Ctx) ?? { on: true, flip: () => {} };\n'),
  'one given by a hook': box("const held = useHeld();\n  return <button onClick={() => held.flip()}>{held.on ? 'on' : 'off'}</button>;", 'const useHeld = () => useContext(Ctx)!;\n'),
};

describe('hooks written in fewer words or more', () => {
  for (const [name, code] of Object.entries(FORMS)) it(name, { skip: NO_PAGE }, () => sameAsReact(code));
});
