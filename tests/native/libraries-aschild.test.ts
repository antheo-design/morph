import assert from 'node:assert/strict';
import { test } from 'node:test';
import { needsKit } from '../native.js';
import { checked, lines, run, wordStyle } from './library-app.js';

/** Parts that hand themselves to the element in them: the element is the box, and the part's place, role and way out stay. */

const DIALOG = `
import * as Dialog from '@radix-ui/react-dialog';
export function App() {
  return (
    <Dialog.Root>
      <Dialog.Trigger>Open</Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay asChild><div className="fixed inset-0 bg-black/50" /></Dialog.Overlay>
        <Dialog.Content asChild className="p-2">
          <section className="fixed left-0 top-10 w-80 bg-white p-4"><Dialog.Title>Rename</Dialog.Title><Dialog.Close>Done</Dialog.Close></section>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}`;

test('the overlay and the content of a dialog can be elements of the project', needsKit, async () => {
  const screen = await run(DIALOG);
  assert.deepEqual(screen.said.filter((one) => !one.startsWith('info')), []);
  await screen.press('Open');
  const box = screen.findAll({ role: 'dialog' }).at(-1); // the first is the layer
  assert.deepEqual([box?.style.position, box?.style.top, box?.style.width, box?.style.padding], ['absolute', 40, 320, 16]);
  assert.equal(box?.name, 'Rename', 'it is called by its title');
  await screen.press('Done');
  assert.doesNotMatch(screen.text(), /Rename/);
  await screen.press('Open');
  await screen.back();
  assert.doesNotMatch(screen.text(), /Rename/, 'the back button closes it');
  await screen.unmount();
});

test('the content of a popover that is an element of the project keeps its place beside the trigger', needsKit, async () => {
  const screen = await run(`
import * as Popover from '@radix-ui/react-popover';
export function App() {
  return (
    <Popover.Root>
      <Popover.Trigger>Open</Popover.Trigger>
      <Popover.Content asChild sideOffset={4}><section className="relative rounded bg-white p-2 text-sm">inside</section></Popover.Content>
    </Popover.Root>
  );
}`);
  await screen.press('Open');
  const box = screen.findAll({ role: 'dialog' }).at(-1); // the first is the layer
  assert.deepEqual([box?.style.padding, box?.style.backgroundColor], [8, '#ffffff']);
  assert.equal(wordStyle(screen, 'inside').fontSize, 14);
  let around = false;
  const walk = (of: ReturnType<typeof screen.tree>, isPlaced: boolean): void => {
    for (const one of of) {
      if (one.role === 'dialog') around = isPlaced;
      walk(one.children.filter((child) => typeof child !== 'string'), one.style.position === 'absolute' && 'left' in one.style);
    }
  };
  walk(screen.tree(), false);
  assert.ok(around, 'the box around it has the place');
  await screen.unmount();
});

test('a component that hands on the props of a content has asChild among them', needsKit, async () => {
  const { diagnostics } = await checked(`
import * as Tooltip from '@radix-ui/react-tooltip';
interface TipProps extends Omit<Tooltip.TooltipContentProps, 'content'> { content: string }
const Tip = ({ children, content, asChild, ...props }: TipProps) => (
  <Tooltip.Provider><Tooltip.Root><Tooltip.Trigger asChild={asChild}>{children}</Tooltip.Trigger><Tooltip.Portal><Tooltip.Content {...props}>{content}</Tooltip.Content></Tooltip.Portal></Tooltip.Root></Tooltip.Provider>
);
export const App = () => <Tip asChild content="more of it"><button>here</button></Tip>;`);
  assert.deepEqual(lines(diagnostics).filter((one) => !one.startsWith('info')), []);
});

test('what is fixed in the layer of a dialog stands in that layer, and says so where a box around it takes it in', needsKit, async () => {
  const app = (box: string): string => `
import * as Dialog from '@radix-ui/react-dialog';
export function App() {
  return (
    <Dialog.Root defaultOpen>
      <Dialog.Portal>
        <div className="${box}"><div className="fixed bottom-2 left-2">corner</div></div>
      </Dialog.Portal>
    </Dialog.Root>
  );
}`;
  const inCover = await run(app('fixed inset-0'));
  assert.deepEqual(inCover.said.filter((one) => !one.startsWith('info')), []);
  assert.match(inCover.text(), /corner/);
  await inCover.unmount();
  const inBox = await run(app('p-4'));
  assert.match(inBox.said.join('\n'), /warning .*placed in the box it is in here/);
  await inBox.unmount();
});
