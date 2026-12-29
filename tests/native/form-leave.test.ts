import assert from 'node:assert/strict';
import { test } from 'node:test';
import { tempProject } from '../helpers.js';
import { needsKit } from '../native.js';
import { sideBySide } from './side-by-side.js';
import { needsPage } from './web-page.js';
import { looked } from './looked.js';

/** A field that is left for something else: a browser takes the focus from it before the press runs. */

const needs = 'skip' in needsKit ? needsKit : needsPage;

test('a field that saves on blur has saved before a button beside it is pressed', needs, async () => {
  const project = tempProject({ 'title.tsx': `
import { useState } from 'react';
function Field({ value, onSave }: { value: string; onSave: (t: string) => void }) {
  const [draft, setDraft] = useState(value);
  return <input aria-label="Title" value={draft} onChange={(e) => setDraft(e.target.value)} onBlur={() => onSave(draft.trim())} />;
}
export function Title({ onSave, onSend }: { onSave: (t: string) => void; onSend: (t: string) => void }) {
  const [title, setTitle] = useState('Plan');
  return (
    <div className="p-4">
      <h2>{title}</h2>
      <Field value={title} onSave={(t) => { setTitle(t); onSave(t); }} />
      <button onClick={() => onSend(title)}>Send</button>
    </div>
  );
}` });
  try {
    const both = await sideBySide(project.file('title.tsx'), { component: 'Title', spies: ['onSave', 'onSend'] });
    await both.type('Title', ' two');
    await both.press('Send');
    assert.deepEqual(both.calls().at(0), ['onSave', 'Plan two']);
    await both.done();
  } finally {
    project.remove();
  }
});

test('a list under a field keeps the focus in it by preventing the press', needs, async () => {
  const project = tempProject({ 'fruit.tsx': `
import { useState } from 'react';
const all = ['Apple', 'Apricot', 'Banana'];
export function Fruit() {
  const [text, setText] = useState('');
  const [open, setOpen] = useState(false);
  return (
    <form className="p-4">
      <input aria-label="Fruit" value={text} onFocus={() => setOpen(true)} onBlur={() => setOpen(false)} onChange={(e) => { setText(e.target.value); setOpen(true); }} />
      {open && all.filter((f) => f.toLowerCase().includes(text)).map((f) => (
        <button type="button" key={f} onMouseDown={(e) => e.preventDefault()} onClick={() => setText(f)}>{f}</button>
      ))}
      <button type="button">Elsewhere</button>
    </form>
  );
}` });
  try {
    const both = await sideBySide(project.file('fruit.tsx'), { component: 'Fruit' });
    await both.type('Fruit', 'ap');
    await both.press('Apple');
    await both.press('Elsewhere');
    await both.done();
  } finally {
    project.remove();
  }
});

test('a box that scrolls hands the first press on a button through while the keyboard is open', async () => {
  const c = await looked(`
export function Page() { return <div className="h-40 overflow-y-auto"><input aria-label="Name" /><button>Save</button></div>; }`);
  assert.equal(c.attributes('ScrollView')['keyboardShouldPersistTaps'], "'handled'");
  const plain = await looked(`export function Page() { return <div className="h-40 overflow-y-auto"><button>Save</button></div>; }`);
  assert.doesNotMatch(plain.code, /keyboardShouldPersistTaps/);
});
