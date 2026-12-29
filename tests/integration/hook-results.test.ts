import { describe, it } from 'node:test';
import { NO_PAGE } from '../readers/page.js';
import { sameAsReact } from './same-as-react.js';

/** What a custom hook gives back: each part keeps following what the hook was given, however the caller takes it. */
const list = (hook: string, take: string, shown: string): string => `import { createContext, useContext, useState, type ReactNode } from 'react';
const Open = createContext<{ at: string; setAt: (id: string) => void }>({ at: '', setAt: () => {} });
${hook}
function Item({ id, at, setAt }: { id: string; at: string; setAt: (id: string) => void }) {
  ${take}
  return ${shown};
}
function Group({ children }: { children: ReactNode }) {
  const [at, setAt] = useState('b');
  return <Open.Provider value={{ at, setAt }}>{children}</Open.Provider>;
}
export default function T() {
  const [at, setAt] = useState('a');
  return <Group><Item id="a" at={at} setAt={setAt} /><Item id="b" at={at} setAt={setAt} /></Group>;
}
`;
const BUTTON = "<button aria-expanded={open} onClick={pick}>{id} {open ? 'open' : 'shut'}</button>";
const RESULTS: Record<string, string> = {
  'an object that reads an argument in a value and in a function': list('const useItem = (id: string, at: string, setAt: (id: string) => void) => ({ open: at === id, pick: () => setAt(id) });', 'const { open, pick } = useItem(id, at, setAt);', BUTTON),
  'one that reads it twice in the same value': list("const useItem = (id: string, at: string, setAt: (id: string) => void) => ({ open: id ? at === id : false, pick: () => { if (id) setAt(id); } });", 'const { open, pick } = useItem(id, at, setAt);', BUTTON),
  'one kept whole': list('const useItem = (id: string, at: string, setAt: (id: string) => void) => ({ open: id.length > 0 && at === id, pick: () => setAt(id) });', 'const item = useItem(id, at, setAt);', BUTTON.replace('={open}', '={item.open}').replace('{pick}', '{item.pick}').replace('{open ?', '{item.open ?')),
  'a pair': list('const useItem = (id: string, at: string, setAt: (id: string) => void) => [at === id, () => setAt(id)] as const;', 'const [open, pick] = useItem(id, at, setAt);', BUTTON),
  'one that reads a context as well': list('function useItem(id: string) {\n  const c = useContext(Open);\n  return { open: c.at === id, pick: () => c.setAt(id) };\n}', 'const { open, pick } = useItem(id);', BUTTON),
  'one that calls a hook that stands below it': list("const useItem = (id: string, at: string, setAt: (id: string) => void) => { const open = useSame(id, at); return { open, pick: () => setAt(id) }; };\nfunction useSame(a: string, b: string) { return a === b; }", 'const { open, pick } = useItem(id, at, setAt);', BUTTON),
  'one with the name of a hook of a library, that stands below': list("const useItem = (id: string, at: string, setAt: (id: string) => void) => { const open = useInView(id, at); return { open, pick: () => setAt(id) }; };\nfunction useInView(a: string, b: string) { const [first] = useState(b); return a === b || (a === first && b === ''); }", 'const { open, pick } = useItem(id, at, setAt);', BUTTON),
  'a value alone': list("const useName = (id: string, at: string) => (at === id ? id.toUpperCase() : id);", 'const name = useName(id, at);', '<button onClick={() => setAt(id)}>{name}</button>'),
};

describe('what a hook gives back', () => {
  for (const [name, code] of Object.entries(RESULTS)) it(name, { skip: NO_PAGE }, () => sameAsReact(code));
});
