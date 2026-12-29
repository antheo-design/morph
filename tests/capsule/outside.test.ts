import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { outsideOf, stayingLine } from '../../src/capsule/instrument/outside.js';
import { readReact } from '../../src/readers/react/index.js';

const own = (from: string): boolean => /^(?:\.|@\/)/.test(from);
function outside(...files: string[]): string[] {
  const all = new Map(files.map((code, i) => [i ? `part${i}.tsx` : 'main.tsx', code]));
  return outsideOf([...all].map(([file, code]) => readReact({ file, code, files: all })), own).map((s) => stayingLine(s));
}
const VARIABLE = 'it is a variable of the file and no state of a component, so every version has its own';
const UNSEEN = 'what a package keeps is not to be seen from outside';
const held = (tag: string, prop: string, what: string, from: string): string => `<${tag}> \`${prop}\` does not travel: ${what} is kept inside \`${from}\`. Keep it in a state of your own and give it as \`${prop}\`, and it does.`;

describe('capsule: state that no version can hand on is named', () => {
  it('a dialog that keeps itself whether it is open', () => {
    const dialog = (props: string): string => `import * as Dialog from '@radix-ui/react-dialog';\nimport { useState } from 'react';\nexport function Dlg() {\n  const [open, setOpen] = useState(false);\n  return <Dialog.Root${props}><Dialog.Trigger>open</Dialog.Trigger><Dialog.Portal><Dialog.Content><Dialog.Title>Hi</Dialog.Title></Dialog.Content></Dialog.Portal></Dialog.Root>;\n}`;
    assert.deepEqual(outside(dialog('')), [`Dlg ${held('Dialog.Root', 'open', 'whether it is open', '@radix-ui/react-dialog')}`]);
    assert.deepEqual(outside(dialog(' defaultOpen')).length, 1);
    assert.deepEqual(outside(dialog(' open={open} onOpenChange={setOpen}')), []);
  });

  it('the same in a component of the project around it, by what its users give it', () => {
    const select = `import { Select as SelectPrimitive } from 'radix-ui';\nconst SelectValue = SelectPrimitive.Value;\nexport function Select(props: React.ComponentProps<typeof SelectPrimitive.Root>) { return <SelectPrimitive.Root {...props} />; }\nexport const Group = SelectPrimitive.Group;\nexport { SelectValue };`;
    const form = (props: string): string => `import { useState } from 'react';\nimport { Select } from '@/part1';\nexport function Form() {\n  const [city, setCity] = useState('Rome');\n  const [open, setOpen] = useState(false);\n  return <Select ${props}><p>{city}</p></Select>;\n}`;
    assert.deepEqual(outside(form('value={city} onValueChange={setCity} open={open} onOpenChange={setOpen}'), select), []);
    assert.deepEqual(outside(form('value={city} onValueChange={setCity}'), select), [`Select ${held('SelectPrimitive.Root', 'open', 'whether it is open', 'radix-ui')}`]);
    const through = `import * as Switch from '@radix-ui/react-switch';\nexport function Toggle({ checked, onCheckedChange }: { checked?: boolean; onCheckedChange?: (on: boolean) => void }) { return <Switch.Root checked={checked} onCheckedChange={onCheckedChange} />; }`;
    const page = (props: string): string => `import { useState } from 'react';\nimport { Toggle } from './part1';\nexport function Page() { const [on, setOn] = useState(false); return <Toggle ${props} />; }`;
    assert.deepEqual(outside(page('checked={on} onCheckedChange={setOn}'), through), []);
    assert.deepEqual(outside(page(''), through), [`Toggle ${held('Switch.Root', 'checked', 'whether it is checked', '@radix-ui/react-switch')}`]);
  });

  it('a constant of the project that is a part of a package', () => {
    const tabs = `import * as TabsPrimitive from '@radix-ui/react-tabs';\nexport const Tabs = TabsPrimitive.Root;\nexport const TabsList = TabsPrimitive.List;`;
    const page = `import { Tabs, TabsList } from './part1';\nexport function Page() { return <Tabs defaultValue="a"><TabsList>x</TabsList></Tabs>; }`;
    assert.deepEqual(outside(page, tabs), [`Page ${held('Tabs', 'value', 'its value', '@radix-ui/react-tabs')}`]);
  });

  it('hooks of packages, and what React keeps by itself', () => {
    const code = `import { useActionState, useTransition } from 'react';\nimport { useToggle } from '@uidotdev/usehooks';\nimport { useMotionValue, useReducedMotion } from 'motion/react';\nimport { useRouter } from 'next/navigation';\nimport { useMine } from './part1';\nexport function Use({ send }: { send: (s: number) => number }) {\n  const [on, toggle] = useToggle(false);\n  const x = useMotionValue(0);\n  const still = useReducedMotion();\n  const router = useRouter();\n  const mine = useMine();\n  const [busy, start] = useTransition();\n  const [state, act] = useActionState(send, 0);\n  return <button onClick={() => { toggle(); act(); start(() => router.refresh()); x.set(1); }}>{String(on)}{state}{mine}{String(still || busy)}</button>;\n}`;
    const mine = `import { useState } from 'react';\nexport function useMine() { const [n] = useState(0); return n; }`;
    assert.deepEqual(outside(code, mine), [
      `Use useToggle does not travel: it is a hook of \`@uidotdev/usehooks\`, and ${UNSEEN}.`,
      `Use useMotionValue does not travel: it is a hook of \`motion/react\`, and ${UNSEEN}.`,
      'Use useActionState does not travel: React keeps the result of the action, and nothing but the action sets it.',
    ]);
  });

  it('a store that a package made in a file of the project', () => {
    const store = `import { create } from 'zustand';\nexport const useCart = create((set: (s: object) => void) => ({ n: 0, add: () => set({ n: 1 }) }));`;
    const code = `import { useCart } from './part1';\nexport function Cart() { const n = useCart((s: { n: number }) => s.n); return <b>{n}</b>; }`;
    assert.deepEqual(outside(code, store), ['Cart useCart does not travel: what it gives is kept where the hook was made, and not in a component.']);
  });

  it('any other package once, and not the ones that only draw', () => {
    const code = `import { Command, CommandInput } from 'cmdk';\nimport { Check } from 'lucide-react';\nimport Link from 'next/link';\nexport function Menu() { return <Command><CommandInput /><Check /><Link href="/">x</Link></Command>; }`;
    assert.deepEqual(outside(code), [`Menu <Command> does not travel: it is a component of \`cmdk\`, and ${UNSEEN}.`]);
  });

  it('variables of the file that are written to, and only those', () => {
    const code = `import { useState } from 'react';
let total = 0;
let last = '';
const seen = new Set<string>();
const box = { n: 0 };
const table = new Map([['a', 1]]);
const names = ['a', 'b'];
let count = 0;
const api = makeApi();
function makeApi() { return { delete: (id: string) => id }; }
function remember(text: string) { last = text; }
for (const n of names) table.set(n, 2);
export function Mod() {
  const [n, setN] = useState(0);
  const press = () => { let count = 0; count++; total += 1; seen.add(String(n)); box.n++; remember('x'); api.delete('1'); const names = [n]; names.push(1); setN(n + count + names.length); };
  return <button onClick={press}>{n}/{total}/{table.size}{last}{count}</button>;
}`;
    assert.deepEqual(outside(code), ['last', 'total', 'seen', 'box'].map((name) => `main.tsx ${name} does not travel: ${VARIABLE}.`));
  });
});
