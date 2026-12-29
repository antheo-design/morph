import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { checkNative } from '../../src/native-check/index.js';
import { PACKAGE_ROOT } from '../helpers.js';
import { toNative } from '../native-helpers.js';
import { needsKit } from '../native.js';
import { moving, near } from './moving.js';

/** Transitions on the parts of a library: their style is a function of the state they are in, and moves from one to the next. */

const fixture = (path: string): string => readFileSync(join(PACKAGE_ROOT, 'tests/fixtures/shadcn', path), 'utf8');
const shadcn = (name: string): Record<string, string> => ({ 'tsconfig.json': fixture('tsconfig.json'), [`ui/${name}.tsx`]: fixture(`ui/${name}.tsx`) });
const said = (screen: { diagnostics: readonly { severity: string; code: string; message: string }[] }): string[] => screen.diagnostics.filter((d) => d.severity !== 'info').map((d) => `${d.code} ${d.message}`);

test('the thumb of a switch slides, and turns round on its way as a finger tells it', needsKit, async () => {
  const screen = await moving(`import * as Switch from '@radix-ui/react-switch';
export default function Airplane() {
  return <Switch.Root aria-label="Airplane mode" className="h-6 w-11 bg-zinc-300 transition-colors duration-200 ease-linear data-[state=checked]:bg-black">
    <Switch.Thumb data-testid="thumb" className="block size-5 bg-white transition-transform duration-200 ease-linear data-[state=checked]:translate-x-5 data-[state=unchecked]:translate-x-0" />
  </Switch.Root>;
}`);
  assert.deepEqual(said(screen), []);
  assert.equal(screen.at('thumb', 'translateX'), 0);
  // a press goes on for a moment after it has run: held for as long as one shows, it runs at its end
  const press = async (label: string): Promise<void> => {
    await screen.press(label, { hold: 130 });
    await screen.advance(100);
  };
  await press('Airplane mode');
  near(screen.at('thumb', 'translateX'), 10, 1.5, 'half way there');
  await screen.advance(200);
  near(screen.at('thumb', 'translateX'), 20, 0.01, 'at the end');
  await press('Airplane mode');
  near(screen.at('thumb', 'translateX'), 10, 1.5, 'half way back');
  await screen.advance(300);
  near(screen.at('thumb', 'translateX'), 0, 0.01, 'back');
});

test('the words of a tab fade to their new colour, those of one that says nothing of it change at once', needsKit, async () => {
  const at = (trigger: string): string => `import * as Tabs from '@radix-ui/react-tabs';
export default function Pages() {
  return <Tabs.Root defaultValue="one"><Tabs.List>
    <Tabs.Trigger value="one">One</Tabs.Trigger>
    <Tabs.Trigger value="two" className="text-[#000000] data-[state=active]:text-[#ffffff] ${trigger}">Two</Tabs.Trigger>
  </Tabs.List></Tabs.Root>;
}`;
  const colour = async (trigger: string): Promise<string> => {
    const screen = await moving(at(trigger));
    assert.deepEqual(said(screen), []);
    await screen.press('Two', { hold: 130 });
    await screen.advance(100);
    return String(screen.at({ type: 'Text', text: 'Two' } as { type: string }, 'color'));
  };
  assert.equal(await colour('transition-colors duration-200 ease-linear'), 'rgba(128, 128, 128, 1)');
  assert.equal(await colour(''), '#ffffff');
});

test('a progress bar goes to its new share', needsKit, async () => {
  const screen = await moving(`import * as Progress from '@radix-ui/react-progress';
export default function Load({ value }: { value: number }) {
  return <Progress.Root value={value} className="h-2 w-full overflow-hidden">
    <Progress.Indicator data-testid="bar" className="h-full w-full bg-black transition-transform duration-200 ease-linear" style={{ transform: \`translateX(-\${100 - value}%)\` }} />
  </Progress.Root>;
}`, { props: { value: 0 } });
  assert.deepEqual(said(screen), []);
  await screen.update({ value: 50 });
  await screen.advance(100);
  near(parseFloat(String(screen.at('bar', 'translateX'))), -75, 4, 'half way');
});

test('with asChild the element inside moves as the part would', needsKit, async () => {
  const screen = await moving(`import * as Tabs from '@radix-ui/react-tabs';
export default function Pages() {
  return <Tabs.Root defaultValue="one"><Tabs.List>
    <Tabs.Trigger asChild value="one" className="opacity-50 transition-opacity duration-200 ease-linear data-[state=active]:opacity-100"><button data-testid="one">One</button></Tabs.Trigger>
    <Tabs.Trigger asChild value="two"><button data-testid="two">Two</button></Tabs.Trigger>
  </Tabs.List></Tabs.Root>;
}`);
  assert.deepEqual(said(screen), []);
  assert.equal(screen.at('one', 'opacity') ?? 1, 1, 'nothing comes in as it is drawn first');
  await screen.press('Two', { hold: 130 });
  await screen.advance(100);
  near(Number(screen.at('one', 'opacity')), 0.75, 0.2, 'on its way');
  await screen.advance(300);
  assert.equal(screen.at('one', 'opacity'), 0.5);
});

test("shadcn/ui's switch, toggle and progress move, say nothing is lost, and have true types", needsKit, async () => {
  for (const name of ['switch', 'toggle', 'progress']) {
    const { files, diagnostics } = await toNative(shadcn(name), `ui/${name}.tsx`, { webViews: false });
    assert.deepEqual(said({ diagnostics }), [], name);
    assert.deepEqual(checkNative(files, { types: true }).findings.filter((f) => f.severity === 'error').map((f) => f.message), [], name);
  }
});
