import { useState, type ComponentType, type ReactNode } from 'react';
type Node = { name: string; children?: Node[] };
const root: Node[] = [{ name: 'src', children: [{ name: 'lib', children: [{ name: 'a.ts' }] }, { name: 'b.ts' }] }, { name: 'c.ts' }];
function Item({ node, depth = 0 }: { node: Node; depth?: number }) {
  const [open, setOpen] = useState(depth < 1);
  return <li><button onClick={() => setOpen(!open)}>{node.name}</button>{open && node.children && <ul>{node.children.map((n) => <Item key={n.name} node={n} depth={depth + 1} />)}</ul>}</li>;
}
export function Files() { return <ul>{root.map((n) => <Item key={n.name} node={n} />)}</ul>; }
export function Nest({ depth = 3 }: { depth?: number }) { return <div className={`d${depth}`}>{depth > 0 ? <Nest depth={depth - 1} /> : 'end'}</div>; }
const Star = ({ size = 1 }: { size?: number }) => <i>{'*'.repeat(size)}</i>;
const Dash = ({ size = 1 }: { size?: number }) => <i>{'-'.repeat(size)}</i>;
const tools: { name: string; Icon: ComponentType<{ size?: number }>; mark?: ReactNode }[] = [{ name: 'star', Icon: Star }, { name: 'dash', Icon: Dash }];
const byName: Record<string, ComponentType<{ size?: number }>> = { star: Star, dash: Dash };
export function Tools() {
  const [on, setOn] = useState('star');
  const Now = byName[on]!;
  return <div>
    {tools.map(({ name, Icon }) => <button key={name} onClick={() => setOn(name)}><Icon size={2} />{name}</button>)}
    {tools.map((tool) => { const Icon = tool.Icon; return <p key={tool.name}><Icon size={3} /></p>; })}
    {tools.map((tool) => <b key={tool.name}><tool.Icon /></b>)}
    <Now size={4} />
  </div>;
}
