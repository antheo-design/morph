// M5: child components with one static root element, used by a parent whose classes read positions across them
// (first: / last: / odd:, a peer pair both ways, [&>button]: and *:). On Angular each child is its root element (a
// plain host form), so these classes match as in React.
import { useState, type ReactNode } from 'react';

export function Segment({ label, active, onPick }: { label: string; active: boolean; onPick: (label: string) => void }) {
  return (
    <button type="button" className={active ? 'bg-blue-600 px-3 py-1 text-white first:rounded-l-lg last:rounded-r-lg' : 'bg-gray-200 px-3 py-1 first:rounded-l-lg last:rounded-r-lg'} onClick={() => onPick(label)}>
      {label}
    </button>
  );
}

export function Row({ name, done, onToggle }: { name: string; done: boolean; onToggle: (name: string) => void }) {
  return (
    <li className="border border-gray-400 px-2 py-1 odd:bg-gray-100 first:rounded-t-lg last:rounded-b-lg" data-done={done ? 'yes' : 'no'} onClick={() => onToggle(name)}>
      {name}: {done ? 'done' : 'open'}
    </li>
  );
}

export function Check({ label, checked, onChange }: { label: string; checked: boolean; onChange: (next: boolean) => void }) {
  return <input type="checkbox" className="peer size-4" aria-label={label} checked={checked} onChange={() => onChange(!checked)} />;
}

export function Tag({ text }: { text: string }) {
  return <span className="px-1 peer-checked:bg-green-600 peer-checked:text-white">{text}</span>;
}

export function Caption({ children }: { children: ReactNode }) {
  return <label className="text-sm text-gray-700 first:font-bold">{children}</label>;
}

export function Crumb({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a href={href} className="px-1 text-blue-700 underline last:no-underline">
      {children}
    </a>
  );
}

export function Card({ title }: { title: string }) {
  return <div className="bg-amber-100">{title}</div>;
}

export function HostlessDemo() {
  const [picked, setPicked] = useState('Day');
  const [done, setDone] = useState<string[]>(['Two']);
  const [on, setOn] = useState(false);
  const toggle = (name: string) => setDone((d) => (d.includes(name) ? d.filter((x) => x !== name) : [...d, name]));
  return (
    <div className="flex w-80 flex-col gap-3 p-4">
      <div className="flex [&>button]:border [&>button]:border-gray-500">
        {['Day', 'Week', 'Month'].map((label) => (
          <Segment key={label} label={label} active={picked === label} onPick={setPicked} />
        ))}
      </div>
      <ul>
        {['One', 'Two', 'Three'].map((name) => (
          <Row key={name} name={name} done={done.includes(name)} onToggle={toggle} />
        ))}
      </ul>
      <div className="flex items-center gap-2">
        <Check label="Notify" checked={on} onChange={setOn} />
        <Tag text="notify me" />
      </div>
      <div className="flex gap-2">
        <Caption>First caption</Caption>
        <Caption>Second caption</Caption>
      </div>
      <nav className="flex">
        <Crumb href="#home">Home</Crumb>
        <Crumb href="#docs">Docs</Crumb>
      </nav>
      <div className="grid grid-cols-2 gap-2 *:rounded-md *:p-2">
        <Card title="Alpha" />
        <Card title="Beta" />
      </div>
    </div>
  );
}
