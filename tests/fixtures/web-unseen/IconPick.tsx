import { useState } from 'react';
import { Check } from 'lucide-react';
const Marks = {
  tick: Check,
  dot: (props: { className?: string }) => <svg viewBox="0 0 10 10" {...props}><circle cx="5" cy="5" r="4" /></svg>,
};
const items: { title: string; icon?: keyof typeof Marks }[] = [{ title: 'One', icon: 'tick' }, { title: 'Two', icon: 'dot' }, { title: 'Three' }];
export function IconPick() {
  const [at, setAt] = useState(0);
  return <ul>{items.map((item, i) => { const Icon = Marks[item.icon || 'dot']; return <li key={item.title}><button aria-pressed={at === i} onClick={() => setAt(i)}><Icon className={at === i ? 'on' : 'off'} />{item.title}</button></li>; })}</ul>;
}
