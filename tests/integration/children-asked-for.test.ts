import { describe, it } from 'node:test';
import { sameAsReact } from './same-as-react.js';
const H = `import * as React from 'react';
import { useState } from 'react';
type Kids = { children?: React.ReactNode };
function Box({ children }: Kids) { const [n, setN] = useState(0); return <section><b onClick={() => setN(n + 1)}>{n}</b>{children ? <div>{children}</div> : <em>empty</em>}</section>; }
function Outer({ children }: Kids) { const [k, setK] = useState(1); return <article onClick={() => setK(k + 1)}>{k}<Box>{children}</Box></article>; }
function Note({ children }: Kids) { const [n, setN] = useState(0); const has = !!children; return <p className={has ? 'full' : 'bare'} onClick={() => setN(n + 1)}>{n}{children != null && <i>{children}</i>}</p>; }
function Maybe({ children }: Kids) { const [n, setN] = useState(0); return <p onClick={() => setN(n + 1)}>{n}<i>{children ?? 'nobody'}</i></p>; }
`;
const c = (name: string, outside: string, body: string, targets?: Parameters<typeof sameAsReact>[1]): void => { it(name, () => sameAsReact(`${H}${outside}\nexport default function T() {\n${body}\n}\n`, targets, 18)); };
describe('children a component asks for', () => {
  c('there while a test holds', '', `const [on, setOn] = useState(false); return <div><button onClick={() => setOn(!on)}>f</button><Box>{on && <p>in</p>}</Box><Box>{on ? <p>yes</p> : null}</Box></div>;`);
  c('none, always, text', '', `const [n, setN] = useState(0); return <div><button onClick={() => setN(n + 1)}>f</button><Box /><Box><p>x</p></Box><Box>words {n}</Box></div>;`);
  c('handed on', '', `const [on, setOn] = useState(false); return <div><button onClick={() => setOn(!on)}>f</button><Outer /><Outer>{on && <p>x</p>}</Outer><Outer><p>y</p></Outer></div>;`);
  c('one of several tests', '', `const [n, setN] = useState(0); return <div><button onClick={() => setN(n + 1)}>f</button><Box>{n % 3 === 0 ? <p>none</p> : n % 3 === 1 ? <u>one</u> : null}</Box></div>;`);
  c('in a loop', '', `const [on, setOn] = useState<string[]>([]); return <div>{['a', 'b'].map((x) => <button key={x} onClick={() => setOn(on.includes(x) ? on.filter((y) => y !== x) : [...on, x])}>{x}</button>)}{['a', 'b'].map((x) => <Box key={x}>{on.includes(x) && <u>{x}</u>}</Box>)}</div>;`);
  c('asked in the body and by != null', '', `const [n, setN] = useState(0); return <div><button onClick={() => setN(n + 1)}>f</button><Note /><Note><u>{n}</u></Note></div>;`);
  c('a fallback', '', `const [n, setN] = useState(0); return <div><button onClick={() => setN(n + 1)}>f</button><Maybe /><Maybe><u>{n}</u></Maybe></div>;`);
  c('a value that narrows', '', `const [user, setUser] = useState<{ name: string } | null>(null); return <div><button onClick={() => setUser(user ? null : { name: 'Ann' })}>f</button><Box>{user && <p>{user.name}</p>}</Box></div>;`);
  c('asked both ways, given or null', `function Both({ children }: Kids) { const [n, setN] = useState(0); return <p onClick={() => setN(n + 1)}>{n}{children && <b>{children}</b>}{children !== undefined && children != null ? 'some' : 'none'}</p>; }`, `const [on, setOn] = useState(false); return <div><button onClick={() => setOn(!on)}>f</button><Both>{on ? <p>x</p> : null}</Both><Both /><Both><p>y</p></Both></div>;`);
  // Angular says it counts content as given all the time (angular-children-test)
  c('asked by != null, given false', '', `const [on, setOn] = useState(false); return <div><button onClick={() => setOn(!on)}>f</button><Maybe>{on ? <p>x</p> : undefined}</Maybe></div>;`, ['vue', 'svelte']);
  // (Angular puts markup in one place only, and says so)
  c('one prop of markup or another', `export function Card({ art, icon, label }: { art?: React.ReactNode; icon?: React.ReactNode; label: string }) { const [n, setN] = useState(0); return <p className={art ? 'with' : ''} data-icon={icon ? '' : undefined} onClick={() => setN(n + 1)}>{label}{n}{art || icon}{icon && <i>{icon}</i>}<u>{art || 'no art'}</u></p>; }`, `const [on, setOn] = useState(false); return <div><button onClick={() => setOn(!on)}>f</button><Card label="a" art={on && <b>art</b>} icon={<b>icon</b>} /><Card label="b" icon="words" /><Card label="c" art={on ? 'text' : undefined} icon={on ? undefined : <b>icon</b>} /></div>;`, ['vue', 'svelte']);
  c('a private one written in place', `function Small({ children }: Kids) { return <div>{children ? <b>{children}</b> : <i>nothing</i>}</div>; }`, `const [on, setOn] = useState(false); return <div><button onClick={() => setOn(!on)}>f</button><Small>{on && <p>in</p>}</Small><Small /></div>;`);
});
