import { useState } from 'react';
interface Node { name: string; kids?: Node[] }
const tree: Node[] = [{ name: 'src', kids: [{ name: 'app.tsx' }, { name: 'lib', kids: [{ name: 'dates.ts' }] }] }, { name: 'readme.md' }];
function Item({ node, depth, picked, onPick }: { node: Node; depth: number; picked: string | null; onPick: (n: string) => void }) {
  const [open, setOpen] = useState(depth === 0);
  return <li><button onClick={() => (node.kids ? setOpen(!open) : onPick(node.name))} style={{ paddingLeft: 8 + depth * 14 }} className={`w-full py-1 text-left ${picked === node.name ? 'bg-sky-100 text-sky-900' : ''} ${node.kids ? 'font-medium' : 'text-slate-500'}`}>{node.kids ? (open ? '▾ ' : '▸ ') : ''}{node.name}</button>{node.kids && open && <ul>{node.kids.map((k) => <Item key={k.name} node={k} depth={depth + 1} picked={picked} onPick={onPick} />)}</ul>}</li>;
}
export function SidebarTree() { const [picked, setPicked] = useState<string | null>(null); return <aside className="w-60 bg-slate-50 p-2 text-sm text-slate-800"><ul>{tree.map((n) => <Item key={n.name} node={n} depth={0} picked={picked} onPick={setPicked} />)}</ul><p className="mt-2 text-xs">{picked ?? 'Nothing open'}</p></aside>; }
