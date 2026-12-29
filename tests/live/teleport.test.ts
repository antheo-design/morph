import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { InstrumentTarget } from '../../src/capsule/instrument/index.js';
import { tempProject } from '../helpers.js';
import { NO_PAGE } from '../readers/page.js';
import { build, pass, type Shown } from './travel.js';

const ALL: InstrumentTarget[] = ['react', 'vue', 'svelte', 'angular'];
/** Angular shows what an event changed in the next frame; the others have done so by then. */
const FRAME = 16;
const one = <T extends Element>(shown: Shown, selector: string): T => {
  const found = shown.container.querySelector(selector);
  assert.ok(found, `${selector} in ${shown.container.innerHTML}`);
  return found as T;
};
async function press(shown: Shown, selector: string): Promise<void> {
  one<HTMLElement>(shown, selector).click();
  await pass(FRAME);
}
async function type(shown: Shown, selector: string, text: string): Promise<void> {
  const field = one<HTMLInputElement>(shown, selector);
  // React watches the property, so the value has to go in under it
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field) as object, 'value')?.set?.call(field, text);
  field.dispatchEvent(new Event('input', { bubbles: true }));
  await pass(FRAME);
}
const pairs = ALL.flatMap((from) => ALL.map((to) => [from, to] as const));

describe('teleport: a running component goes on in another framework', { skip: NO_PAGE }, () => {
  it('text, numbers, lists and what is open', async () => {
    const project = tempProject({ 'Notes.tsx': `
      import { useState } from 'react';
      export function Notes({ title, onSave }: { title: string; onSave?: (all: string[]) => void }) {
        const [open, setOpen] = useState(false);
        const [draft, setDraft] = useState('');
        const [notes, setNotes] = useState<string[]>(() => ['first']);
        return (
          <section>
            <button className="toggle" onClick={() => setOpen(!open)}>{title}: {notes.length}</button>
            {open && (
              <form onSubmit={(e) => { e.preventDefault(); setNotes([...notes, draft]); setDraft(''); }}>
                <input value={draft} onChange={(e) => setDraft(e.target.value)} />
                <button className="add" type="button" onClick={() => { setNotes((all) => [...all, draft]); setDraft(''); }}>Add</button>
                <button className="save" type="button" onClick={() => onSave?.(notes)}>Save</button>
                <ul>{notes.map((note, i) => <li key={i}>{note}</li>)}</ul>
              </form>
            )}
          </section>
        );
      }` });
    const { show } = await build(project.file('Notes.tsx'), ALL, { title: 'Notes' });
    for (const [from, to] of pairs) {
      const here = await show(from);
      await press(here, '.toggle');
      await type(here, 'input', 'second');
      await press(here, '.add');
      await type(here, 'input', 'half a wo');
      const capsule = here.pack();
      await here.close();
      assert.deepStrictEqual(capsule.left, []);

      const there = await show(to, capsule);
      assert.deepStrictEqual(there.left, [], `${from} to ${to}`);
      assert.equal(one<HTMLInputElement>(there, 'input').value, 'half a wo', `${from} to ${to}`);
      assert.equal(one(there, 'ul').textContent, 'firstsecond');
      // it is not a picture of the state: it goes on working
      await press(there, '.add');
      await press(there, '.save');
      assert.deepStrictEqual(there.called, ['onSave(["first","second","half a wo"])']);
      await there.close();
    }
    project.remove();
  });

  it('one version follows another, whatever its state is called', async () => {
    const project = tempProject({ 'Slider.tsx': `
      import { useRef, useState } from 'react';
      export function Slider() {
        const [value, setValue] = useState(1);
        const [next, setNext] = useState('');
        const given = useRef(0);
        return <button onClick={() => { given.current += 5; setValue(value + 1); setNext(next + String(given.current)); }}>{value} {next}</button>;
      }` });
    try {
      const { show } = await build(project.file('Slider.tsx'), ALL);
      const from = await show('react');
      await press(from, 'button');
      await press(from, 'button');
      const capsule = from.pack();
      await from.close();
      for (const framework of ALL) {
        const beside = await show(framework);
        assert.deepStrictEqual(await beside.follow(capsule), [], framework);
        assert.equal(one(beside, 'button').textContent, '3 510', framework);
        await press(beside, 'button');
        assert.equal(one(beside, 'button').textContent, '4 51015', `${framework}: it goes on from what it followed`);
        await beside.close();
      }
    } finally {
      project.remove();
    }
  });
});
