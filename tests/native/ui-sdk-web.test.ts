import assert from 'node:assert/strict';
import { test } from 'node:test';
import { tempProject } from '../helpers.js';
import { needsKit } from '../native.js';
import { sideBySide, type SideBySide, type Together } from './side-by-side.js';
import { HEAD, LAMP, SEARCH, TASKS } from './ui-sdk-apps.js';
import { needsUiSdk } from './web-page.js';

/**
 * The same components twice: with the React adapter of UI SDK on a page, and with ours on a phone. After every step both
 * say the same, stand in the same state and have called their owner with the same values in the same order.
 */
const needs = { ...needsKit, ...needsUiSdk };

async function beside(app: string, how: Omit<Together, 'component'>, act: (both: SideBySide) => Promise<void>): Promise<void> {
  const project = tempProject({ 'App.tsx': `${HEAD}${app}` });
  try {
    const both = await sideBySide(project.file('App.tsx'), { component: 'App', ...how });
    await act(both);
    await both.done();
  } finally {
    project.remove();
  }
}

for (const strict of [false, true]) {
  const [open, close] = strict ? ['<StrictMode>', '</StrictMode>'] : ['<>', '</>'];
  test(`a value it holds itself, one its owner holds, and one that is refused${strict ? ', in StrictMode' : ''}`, needs, async () => {
    await beside(`${LAMP}
export function App({ onHeard }: { onHeard: (who: string, on: boolean, reason?: string) => void }) {
  const [on, setOn] = useState(true);
  const [isThere, setThere] = useState(true);
  return (
    ${open}
      {isThere && (
        <Lamp.Root defaultOn onOnChange={(next, { reason }) => onHeard('own', next, reason)}>
          <Lamp.Control>Own</Lamp.Control>
          <Lamp.Note>Own is lit</Lamp.Note>
        </Lamp.Root>
      )}
      <Lamp.Root on={on} onOnChange={(next, { reason }) => { onHeard('held', next, reason); setOn(next); }}>
        <Lamp.Control onClick={() => onHeard('mine', on)}>Held</Lamp.Control>
        <Lamp.Note render={<p>Held is lit</p>} />
      </Lamp.Root>
      <Lamp.Root on={false} onOnChange={(next) => onHeard('refused', next)}>
        <Lamp.Control render={(props, state) => <button {...props}>Refused</button>} />
        <Lamp.Note>Never lit</Lamp.Note>
      </Lamp.Root>
      <button onClick={() => setThere(!isThere)}>Take away</button>
      <button onClick={() => setOn(!on)}>Set it</button>
    ${close}
  );
}`, { spies: ['onHeard'] }, async (both) => {
      for (const name of ['Own', 'Held', 'Held', 'Refused', 'Refused', 'Set it', 'Own', 'Take away', 'Take away', 'Own', 'Held']) await both.press(name);
      assert.ok(both.calls().length >= 9, 'the owner heard of it');
    });
  });
}

test('parts by key come, go and change their order, and an agent gets the same answers', needs, async () => {
  await beside(`${TASKS}
const agent = createAgent();
export function App({ onHeard }: { onHeard: (...what: unknown[]) => void }) {
  const [tasks, setTasks] = useState<Task[]>([{ id: 'a', label: 'Water plants', done: false }, { id: 'b', label: 'Post letter', done: false }]);
  const ask = async () => {
    const found = agent.snapshot()[0];
    onHeard('sees', found?.component, found?.actions, found?.items);
    for (const [action, what] of [['finish', 'Post letter'], ['finish', 'Nothing'], ['explode', '']]) {
      const { ok, error, steps } = await agent.act({ steps: [{ ref: found?.ref ?? '', action, args: [what] }] });
      onHeard(action, what, ok, error?.message, steps.length);
    }
  };
  return (
    <div>
      <Tasks.Root tasks={tasks}>
        {tasks.map((task) => (
          <li key={task.id}>
            <Tasks.Tick value={task.id} onClick={() => { onHeard('ticked', task.id); setTasks((all) => all.map((one) => (one.id === task.id ? { ...one, done: !one.done } : one))); }}>
              {task.label}{task.done ? ' (done)' : ''}
            </Tasks.Tick>
          </li>
        ))}
      </Tasks.Root>
      <button onClick={() => setTasks((all) => [{ id: 'n' + all.length, label: 'Task ' + all.length, done: false }, ...all].reverse())}>Add</button>
      <button onClick={() => setTasks((all) => all.slice(1))}>Drop</button>
      {/* a moment later, so that both sides answer in the same step */}
      <button onClick={() => void setTimeout(() => void ask(), 500)}>Ask</button>
    </div>
  );
}`, { spies: ['onHeard'] }, async (both) => {
    await both.press('Water plants');
    for (const name of ['Add', 'Add', 'Drop', 'Task 3']) await both.press(name);
    await both.press('Ask');
    for (let i = 0; i < 20; i++) await both.page.advance(200);
    await both.screen.advance(4000);
    await both.advance(10);
    assert.ok(both.calls().some((call) => call[1] === 'explode'), 'the agent answered');
    // the agent's press comes from no step of this test, which is what React's note is about
    both.page.log.splice(0, both.page.log.length, ...both.page.log.filter((line) => !line.includes('not wrapped in act')));
  });
});

test('a field its primitive holds is typed in and emptied', needs, async () => {
  await beside(`${SEARCH}
export function App({ onQuery, onPick }: { onQuery: (query: string) => void; onPick: (query: string) => void }) {
  return (
    <Search.Root defaultQuery="te" onQueryChange={(query) => onQuery(query)} onPick={(query) => onPick(query)}>
      <Search.Field aria-label="Find" />
      <Search.Clear>x</Search.Clear>
    </Search.Root>
  );
}`, { spies: ['onQuery', 'onPick'] }, async (both) => {
    await both.type('Find', 'a');
    await both.type('Find', '\n');
    await both.press('Clear');
    await both.type('Find', 'milk');
    assert.deepEqual(both.calls().slice(0, 3), [['onQuery', 'tea'], ['onPick', 'tea'], ['onQuery', '']]);
  });
});
