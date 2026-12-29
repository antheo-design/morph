import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import vm from 'node:vm';
import { describe, it } from 'node:test';
import type { RunningComponent } from '../../src/capsule/runtime/drive.js';
import type { Capsule } from '../../src/capsule/index.js';
import { Board, Pane } from '../../src/live/page/board.js';
import type { VersionNews } from '../../src/live/page/messages.js';
import { LiveSession, type LiveVersion } from '../../src/live/session.js';
import { tempProject } from '../helpers.js';
import { NO_PAGE, openPage } from '../readers/page.js';
import { pass } from './travel.js';

const TODO = `import { useReducer, useRef, useState } from 'react';
import { Row } from './Row';
export function Todo() {
  const [items, setItems] = useState([{ id: 1, text: 'milk' }]);
  const [draft, setDraft] = useState('');
  const [size, setSize] = useState(1);
  const [log, add] = useReducer((all: string[], one: string) => [...all, one], []);
  const next = useRef(2);
  return (
    <section>
      <input value={draft} onChange={(e) => setDraft(e.target.value)} />
      <button className="add" onClick={() => { setItems([...items, { id: next.current++, text: draft }]); add('added ' + draft); setDraft(''); }}>Add</button>
      <ul>{items.map((item) => <Row key={item.id} text={item.text} />)}</ul>
      <p className="log">{log.join(', ')}</p>
      <b onClick={() => setSize(size + 1)}>{size}</b>
    </section>
  );
}
`;
const ROW = `import { useState } from 'react';
export function Row({ text }: { text: string }) {
  const [done, setDone] = useState(false);
  return <li className={done ? 'done' : ''} onClick={() => setDone(!done)}>{text}</li>;
}
`;

type Morph = (container: Element, capsule: Capsule | null, onCall: () => void) => Promise<RunningComponent>;

describe('an edit while the component is in use', { skip: NO_PAGE }, () => {
  it('every version goes on where it was, with the new code', async () => {
    await openPage();
    document.body.innerHTML = '';
    const project = tempProject({ 'Todo.tsx': TODO, 'Row.tsx': ROW });
    const session = new LiveSession(project.file('Todo.tsx'), { targets: ['react', 'vue'], root: project.dir });
    const board = new Board();
    const problems: (string | null)[] = [];
    const places = new Map<string, HTMLElement>();
    const newsOf = (v: LiveVersion): VersionNews => ({ kind: 'version', framework: v.framework, version: v.version, vendor: v.vendor.id, status: v.status, notes: [], problem: v.problem, firsts: v.firsts, staying: [] });
    const bring = async (): Promise<void> => {
      const edit = await session.update();
      assert.equal(edit.problem, null);
      for (const [framework, version] of session.versions) {
        let pane = board.panes.get(framework);
        if (!pane) {
          const place = document.body.appendChild(document.createElement('main'));
          places.set(framework, place);
          pane = new Pane({
            open: async ({ framework: own }) => {
              const { vendor, js } = session.versions.get(own as 'vue')!;
              vm.runInThisContext(vendor.js);
              vm.runInThisContext(js);
              const morph = (globalThis as unknown as { morphFrame: Morph }).morphFrame;
              const container = place.appendChild(document.createElement('div'));
              return { start: (capsule) => morph(container, capsule, () => {}), show: () => {}, remove: () => container.remove() };
            },
            report: (problem) => void problems.push(problem),
          });
          board.panes.set(framework, pane);
        }
        const shown = pane.bring(newsOf(version));
        await pass(50);
        await shown;
      }
    };
    const at = (framework: string, selector: string): HTMLElement => places.get(framework)!.querySelector<HTMLElement>(selector)!;
    const see = (framework: string): unknown => ({
      typed: (at(framework, 'input') as HTMLInputElement).value,
      rows: [...places.get(framework)!.querySelectorAll('li')].map((li) => `${li.textContent}${li.className === 'done' ? ' done' : ''}`),
      log: at(framework, '.log').textContent,
      size: at(framework, 'b').textContent,
    });
    const both = (): unknown[] => [see('react'), see('vue')];
    const type = async (framework: string, text: string): Promise<void> => {
      const field = at(framework, 'input');
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field) as object, 'value')?.set?.call(field, text);
      field.dispatchEvent(new Event('input', { bubbles: true }));
      await pass();
    };

    try {
      await bring();
      // used in React; Vue follows, a reducer and a list with state of its own among it
      await type('react', 'bread');
      at('react', '.add').click();
      await pass();
      at('react', 'li:last-child').click();
      at('react', 'b').click();
      await type('react', 'half a wo');
      board.touch('react', 0);
      board.step(0);
      await pass(100);
      const used = { typed: 'half a wo', rows: ['milk', 'bread done'], log: 'added bread', size: '2' };
      assert.deepStrictEqual(both(), [used, used]);

      // the row's file is edited
      writeFileSync(project.file('Row.tsx'), ROW.replace('<li className', '<li title="new" className'));
      await bring();
      assert.deepStrictEqual(both(), [used, used]);
      assert.deepStrictEqual([at('react', 'li').title, at('vue', 'li').title], ['new', 'new']);
      assert.deepStrictEqual([...places.values()].map((place) => place.children.length), [1, 1], 'the old versions are gone');

      // a new state, one whose first value is edited, and one that goes
      writeFileSync(project.file('Todo.tsx'), TODO.replace('useState(1)', 'useState(40)').replace('  const next', "  const [more] = useState('new');\n  const next").replace('<p className="log">{log.join(', '<p className="log">{more}: {log.join('));
      await bring();
      const edited = { ...used, log: 'new: added bread', size: '40' };
      assert.deepStrictEqual(both(), [edited, edited]);

      // and it goes on working, now used in Vue
      at('vue', '.add').click();
      await pass();
      board.touch('vue', 1);
      board.step(1);
      await pass(100);
      const last = { typed: '', rows: ['milk', 'bread done', 'half a wo'], log: 'new: added bread, added half a wo', size: '40' };
      assert.deepStrictEqual(both(), [last, last]);
      assert.deepStrictEqual(problems.filter((p) => p !== null), []);

      // an edit whose component fails when it starts: what ran goes on running
      writeFileSync(project.file('Todo.tsx'), TODO.replace('  return (', "  if (items.length) throw new Error('no rows wanted');\n  return ("));
      const reported = globalThis.reportError;
      globalThis.reportError = () => {};
      const [error, warn] = [console.error, console.warn];
      console.error = console.warn = () => {};
      await bring();
      Object.assign(console, { error, warn });
      globalThis.reportError = reported;
      assert.deepStrictEqual(both(), [last, last]);
      assert.deepStrictEqual(problems.filter((p) => p !== null), ['no rows wanted', 'no rows wanted']);
    } finally {
      for (const pane of board.panes.values()) await pane.close();
      await session.close();
      project.remove();
    }
  });
});
