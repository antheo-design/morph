import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkNative } from '../../src/native-check/index.js';
import { render } from '../../src/native-check/render/index.js';
import type { Diagnostic } from '../../src/types.js';
import { toNative } from '../native-helpers.js';
import { needsKit } from '../native.js';
import { looked } from './looked.js';
import { moving } from './moving.js';

/** `:has(> img)` of an element that is handed what stands in it. */

const said = (diagnostics: readonly Diagnostic[]): string[] => diagnostics.filter((d) => /^native-(?:style|state|still|class)$/.test(d.code) && d.severity !== 'info').map((d) => d.message);
const css = '.art { width: 80px; height: 60px; } .art:has(> img, > video) { width: 200px; } .art:has(> .big) { height: 90px; }';

test('a box asks whether what it was handed is a picture', async () => {
  const screen = await moving(
    `import './art.css';
    import type { ReactNode } from 'react';
    function Band({ art }: { art?: ReactNode }) { return <div>{art && <div data-testid="art" className="art">{art}</div>}</div>; }
    const PICTURES: { [name: string]: ReactNode } = {
      sized: <img src="https://a.b/c.png" alt="" width={20} height={20} />,
      free: <img src="https://a.b/c.png" alt="" />,
      both: <><i>x</i><img src="https://a.b/c.png" alt="" /></>,
      deep: <div><img src="https://a.b/c.png" alt="" width={20} height={20} /></div>,
    };
    export default function Page({ which }: { which: string }) { return <Band art={PICTURES[which] ?? 'words'} />; }`,
    { props: { which: 'words' } },
    { 'art.css': css.replace(/ \.art:has\(> \.big.*/, '') },
  );
  assert.deepEqual(said(screen.diagnostics), []);
  const widths: unknown[] = [screen.at('art', 'width')];
  for (const which of ['sized', 'free', 'both', 'deep']) {
    await screen.update({ which });
    widths.push(screen.at('art', 'width'));
  }
  assert.deepEqual(widths, [80, 200, 200, 200, 80]);
});

test('what cannot be asked when the app runs is told', async () => {
  const { diagnostics } = await looked(
    `import './art.css';
    import type { ReactNode } from 'react';
    export function Band({ art }: { art?: ReactNode }) { return <div className="art">{art}</div>; }`,
    { 'art.css': '.art { width: 80px; } .art:has(> hr) { width: 90px; }' },
  );
  assert.match(said(diagnostics).join(), /:has\(\)/);
});

test('a button, a grid and a box find the drawing they are handed, whoever draws it', needsKit, async () => {
  const code = `import type { ComponentProps, ReactNode } from 'react';
import { Plus } from 'lucide-react';
import { Slot } from '@radix-ui/react-slot';
const Own = ({ on = true }: { on?: boolean }) => (on ? <svg viewBox="0 0 10 10" className="size-4"><path d="M0 0L10 10" /></svg> : null);
function Button({ asChild, className, ...props }: ComponentProps<'button'> & { asChild?: boolean }) {
  const Comp = asChild ? Slot : 'button';
  return <Comp className={'inline-flex px-4 transition-all has-[>svg]:px-3 ' + (className ?? '')} {...props} />;
}
function Alert(props: ComponentProps<'div'>) { return <div className="grid grid-cols-[0_1fr] gap-y-1 pl-4 has-[>svg]:gap-x-3 has-[>svg]:pl-2" {...props} />; }
function Badge({ children, id }: { children: ReactNode; id: string }) { return <div data-testid={id} className="flex pt-4 has-[>svg]:pt-1">{children}</div>; }
export function Page({ on }: { on: boolean }) {
  return (
    <div>
      <Button data-testid="words">Save</Button>
      <Button data-testid="lucide"><Plus /> Add</Button>
      <Button data-testid="link" asChild><a href="https://a.b">{on && <Own />}<b>Go</b></a></Button>
      <Alert data-testid="alert">{on && <Own />}<p>Careful</p></Alert>
      <Alert data-testid="calm"><p>Fine</p></Alert>
      <Badge id="badge">{on && <Own />}<span>1</span></Badge>
      <Badge id="deep"><div><Own /></div></Badge>
      <Badge id="none"><Own on={false} /></Badge>
    </div>
  );
}
`;
  const { files, diagnostics } = await toNative({ 'src.tsx': code }, 'src.tsx', { webViews: false });
  assert.deepEqual(said(diagnostics), []);
  assert.deepEqual(checkNative(files, { types: true }).findings.filter((f) => f.severity === 'error').map((f) => f.message), []);
  const screen = await render(files, { entry: 'src.tsx', component: 'Page', props: { on: true } });
  const side = (id: string, ...names: string[]): unknown => {
    const style = screen.findAll({ testID: id })[0]!.style as Record<string, unknown>;
    return names.map((name) => style[name]).find((value) => value !== undefined);
  };
  const seen = (): unknown[] => [
    ...['words', 'lucide', 'link'].map((id) => side(id, 'paddingHorizontal', 'paddingLeft')),
    ...['alert', 'calm'].map((id) => side(id, 'paddingLeft')),
    ...['badge', 'deep', 'none'].map((id) => side(id, 'paddingTop')),
  ];
  assert.deepEqual(seen(), [16, 12, 12, 8, 16, 4, 16, 16]);
  await screen.update({ on: false });
  // `transition-all` of the button moves it there; what was only found at the first look did not move
  await screen.advance(200);
  assert.deepEqual(seen(), [16, 12, 16, 16, 16, 16, 16, 16]);
  await screen.unmount();
});
