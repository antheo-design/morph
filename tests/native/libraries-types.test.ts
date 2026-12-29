import assert from 'node:assert/strict';
import { test } from 'node:test';
import { needsKit } from '../native.js';
import { checked, lines, run, said } from './library-app.js';

/** The output with TypeScript over it: the helpers take what the libraries take, and the types people import are there. */

test('one open item is a string and several are a list, for the owner of an accordion and of a toggle group', needsKit, async () => {
  const { diagnostics } = await checked(`
import { useState } from 'react';
import * as Accordion from '@radix-ui/react-accordion';
import { ToggleGroup } from 'radix-ui';
export function App() {
  const [open, setOpen] = useState('a');
  const [many, setMany] = useState<string[]>(['a']);
  return (
    <div>
      <Accordion.Root type="single" collapsible value={open} onValueChange={setOpen}><Accordion.Item value="a"><Accordion.Content>one</Accordion.Content></Accordion.Item></Accordion.Root>
      <Accordion.Root type="multiple" value={many} onValueChange={setMany}><Accordion.Item value="a"><Accordion.Content>two</Accordion.Content></Accordion.Item></Accordion.Root>
      <ToggleGroup.Root type="single" value={open} onValueChange={(value) => { if (value) setOpen(value); }}><ToggleGroup.Item value="a">a</ToggleGroup.Item></ToggleGroup.Root>
      <ToggleGroup.Root type="multiple" value={many} onValueChange={(values) => setMany(values.slice(0, 2))}><ToggleGroup.Item value="a">b</ToggleGroup.Item></ToggleGroup.Root>
    </div>
  );
}`);
  assert.deepEqual(lines(diagnostics), []);
});

const TYPES = `
import { useRef } from 'react';
import type { DropdownMenuCheckboxItemProps } from '@radix-ui/react-dropdown-menu';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { type DialogContentProps, type DialogProps } from '@radix-ui/react-dialog';
import { Panel, PanelGroup, type ImperativePanelHandle } from 'react-resizable-panels';
type Checked = DropdownMenuCheckboxItemProps['checked'];
interface SheetProps extends DialogProps { title: string }
type Inside = DialogPrimitive.DialogTitleProps;
export function App({ on = true, title = 'a', inside, words }: { on?: Checked; title?: SheetProps['title']; inside?: DialogContentProps; words?: Inside }) {
  const panel = useRef<ImperativePanelHandle>(null);
  return <div><p>{String(on)} {title} {inside || words ? 'x' : 'y'}</p><button onClick={() => panel.current?.collapse()}>Fold</button><PanelGroup direction="horizontal"><Panel ref={panel}><p>a</p></Panel></PanelGroup></div>;
}`;

test('the types of the parts can be imported by their names, and are those of the parts', needsKit, async () => {
  const { diagnostics, files } = await checked(TYPES);
  assert.deepEqual(lines(diagnostics), []);
  const code = files.find((f) => f.path === 'App.tsx')?.contents ?? '';
  assert.match(code, /type DropdownMenuCheckboxItemProps = ComponentProps<typeof \w*CheckboxItem\w*>/);
  assert.match(code, /type Inside = ComponentProps<typeof \w*Title\w*>/);
});

test('a type with no counterpart is told about and stands as any, not as an import of nothing', needsKit, async () => {
  const app = `
import type { DropzoneState } from 'react-day-picker';
export function App({ state }: { state?: DropzoneState }) { return <p>{state ? 'on' : 'off'}</p>; }`;
  assert.deepEqual((await said(app)).map((m) => m.split(' ').slice(0, 2).join(' ')), ['warning 2']);
  const { diagnostics, files } = await checked(app);
  assert.deepEqual(diagnostics.filter((d) => d.code === 'type-error'), []);
  assert.match(files.find((f) => f.path === 'App.tsx')?.contents ?? '', /type DropzoneState = any/);
});

test('a calendar with parts of its own, week numbers and a style that is handed on is typed as react-day-picker types it', needsKit, async () => {
  const { diagnostics } = await checked(`
import type { ComponentProps } from 'react';
import { DayPicker, type DayButton } from 'react-day-picker';
function Button({ className, ...props }: ComponentProps<'button'>) { return <button className={className} {...props} />; }
function Day({ day, modifiers, ...props }: ComponentProps<typeof DayButton>) { return <Button {...props}>{modifiers.today ? '*' : day.date.getDate()}</Button>; }
export function App({ components, ...props }: ComponentProps<typeof DayPicker>) {
  return (
    <DayPicker
      {...props}
      className={props.showWeekNumber ? 'p-4' : 'p-2'}
      components={{
        Root: ({ className, rootRef, ...rest }) => <div ref={rootRef} className={className} {...rest} />,
        Chevron: ({ orientation }) => <i>{orientation === 'left' ? 'back' : 'on'}</i>,
        WeekNumber: ({ children }) => <b>{children}</b>,
        DayButton: Day,
        ...components,
      }}
    />
  );
}`);
  assert.deepEqual(diagnostics.filter((d) => d.code === 'type-error'), []);
});

test('words in a slider are words on a phone', needsKit, async () => {
  const { diagnostics } = await checked(`
import * as Slider from '@radix-ui/react-slider';
export function App() { return <Slider.Root defaultValue={[20]}>Loud<Slider.Track><Slider.Range /></Slider.Track><Slider.Thumb /></Slider.Root>; }`);
  assert.deepEqual(diagnostics.filter((d) => /^rn-text/.test(d.code)), []);
});

test('a wrapper named after the part it wraps, and a submit that is typed for any event of React', needsKit, async () => {
  const { diagnostics, files } = await checked(`
import * as React from 'react';
import * as DialogPrimitive from '@radix-ui/react-dialog';
const Shade = React.forwardRef<React.ElementRef<typeof DialogPrimitive.Overlay>, React.ComponentPropsWithoutRef<typeof DialogPrimitive.Overlay>>(({ className, ...props }, ref) => <DialogPrimitive.Overlay ref={ref} className={className} {...props} />);
Shade.displayName = DialogPrimitive.Overlay.displayName;
const send = (then: () => void) => async (event?: React.BaseSyntheticEvent): Promise<void> => {
  event?.preventDefault?.();
  event?.persist?.();
  then();
};
export function App({ onSent = () => {} }: { onSent?: () => void }) {
  return <DialogPrimitive.Root open><DialogPrimitive.Portal><Shade /><DialogPrimitive.Content><form onSubmit={send(onSent)}><input name="a" /><button>Send</button></form></DialogPrimitive.Content></DialogPrimitive.Portal></DialogPrimitive.Root>;
}`);
  assert.deepEqual(lines(diagnostics), []);
  assert.match(files.find((f) => f.path === 'App.tsx')?.contents ?? '', /Shade\.displayName = 'DialogOverlay'/);
});

test('a part under another name keeps its name on the web to itself, a mark on it is no prop, and a portal may be given a class', needsKit, async () => {
  const { diagnostics } = await checked(`
import * as A from '@radix-ui/react-accordion';
import * as D from '@radix-ui/react-alert-dialog';
import * as S from '@radix-ui/react-scroll-area';
import type { ComponentPropsWithoutRef } from 'react';
const Accordion = A.Root;
Accordion.displayName = 'Accordion';
const Portal = ({ className, children, ...props }: ComponentPropsWithoutRef<typeof D.Portal> & { className?: string }) => <D.Portal className={className} {...props}>{children}</D.Portal>;
Portal.displayName = D.Portal.displayName;
export function App() {
  return (
    <div>
      <Accordion type="single"><A.Item value="a" tremor-id="item"><A.Content>one</A.Content></A.Item></Accordion>
      <D.Root><Portal><D.Content><D.Title>sure</D.Title></D.Content></Portal></D.Root>
      <S.Root type="always"><S.Viewport><p>long</p></S.Viewport></S.Root>
    </div>
  );
}`);
  assert.deepEqual(lines(diagnostics), []);
});

test('the classes of the box around the slots of a code are its style, also those another component hands it', needsKit, async () => {
  const app = {
    'App.tsx': `
import { Code } from './code';
export function App() { return <Code maxLength={2} containerClassName="gap-4"><p>slots</p></Code>; }`,
    'code.tsx': `
import { OTPInput } from 'input-otp';
import type { ComponentProps } from 'react';
import { twMerge } from 'tailwind-merge';
export function Code({ className, containerClassName, ...props }: ComponentProps<typeof OTPInput> & { containerClassName?: string }) {
  return <OTPInput containerClassName={twMerge('flex items-center gap-2 has-disabled:opacity-50', containerClassName)} className={twMerge('disabled:cursor-not-allowed', className)} {...props} />;
}`,
  };
  const { diagnostics } = await checked(app);
  assert.deepEqual(lines(diagnostics).filter((one) => !one.startsWith('info')), []);
  const screen = await run(app);
  const { gap, rowGap = gap, flexDirection } = screen.get({ type: 'Pressable' }).style;
  assert.deepEqual([rowGap, flexDirection], [16, 'row']);
  await screen.unmount();
});
