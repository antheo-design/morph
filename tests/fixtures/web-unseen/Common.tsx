import { createContext, Fragment, lazy, memo, Suspense, useContext, useId, useImperativeHandle, useMemo, useRef, useState, forwardRef, type ComponentProps, type ElementType, type ReactNode } from 'react';

interface TabsValue { value: string; pick: (value: string) => void }
const TabsContext = createContext<TabsValue>({ value: '', pick: () => {} });
export function Tabs({ start, children }: { start: string; children: ReactNode }) {
  const [value, pick] = useState(start);
  const given = useMemo(() => ({ value, pick }), [value]);
  return <TabsContext.Provider value={given}><div>{children}</div></TabsContext.Provider>;
}
Tabs.List = function TabsList({ children }: { children: ReactNode }) { return <div role="tablist">{children}</div>; };
Tabs.Tab = function Tab({ value, children }: { value: string; children: ReactNode }) {
  const tabs = useContext(TabsContext);
  return <button role="tab" aria-selected={tabs.value === value} onClick={() => tabs.pick(value)}>{children}</button>;
};
Tabs.Panel = function Panel({ value, children }: { value: string; children: ReactNode }) {
  const tabs = useContext(TabsContext);
  return tabs.value === value ? <div role="tabpanel">{children}</div> : null;
};
export function TabsApp() {
  return <Tabs start="one"><Tabs.List><Tabs.Tab value="one">One</Tabs.Tab><Tabs.Tab value="two">Two</Tabs.Tab></Tabs.List><Tabs.Panel value="one">First</Tabs.Panel><Tabs.Panel value="two">Second</Tabs.Panel></Tabs>;
}

type BoxProps<T extends ElementType> = { as?: T; children?: ReactNode } & Omit<ComponentProps<T>, 'as' | 'children'>;
export function Box<T extends ElementType = 'div'>({ as, children, ...rest }: BoxProps<T>) {
  const Tag: ElementType = as ?? 'div';
  return <Tag {...rest}>{children}</Tag>;
}
export function BoxApp() {
  const [n, setN] = useState(0);
  return <Box className="outer"><Box as="h2" id="t">Count {n}</Box><Box as="button" type="button" onClick={() => setN(n + 1)}>More</Box></Box>;
}

interface FieldHandle { clear: () => void; focus: () => void }
const Field = forwardRef<FieldHandle, { label: string }>(function Field({ label }, ref) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const [text, setText] = useState('');
  useImperativeHandle(ref, () => ({ clear: () => setText(''), focus: () => input.current?.focus() }), []);
  return <p><label htmlFor={id}>{label}</label><input id={id} ref={input} value={text} onChange={(e) => setText(e.target.value)} /><i>{text.length}</i></p>;
});
export function HandleApp() {
  const field = useRef<FieldHandle>(null);
  return <div><Field label="Name" ref={field} /><button onClick={() => { field.current?.clear(); field.current?.focus(); }}>Clear</button></div>;
}

const Row = memo(function Row({ name, onPick }: { name: string; onPick: (name: string) => void }) { return <li><button onClick={() => onPick(name)}>{name}</button></li>; });
export function Picker() {
  const [picked, setPicked] = useState<string[]>([]);
  const names = ['x', 'y', 'z'];
  return <Fragment><ul>{names.map((name) => <Row key={name} name={name} onPick={(one) => setPicked((all) => (all.includes(one) ? all.filter((o) => o !== one) : [...all, one]))} />)}</ul><p>{picked.join(' ') || 'none'}</p></Fragment>;
}
