import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkNative } from '../../src/native-check/index.js';
import { render, type RenderOptions } from '../../src/native-check/render/index.js';
import { needsKit } from '../native.js';
import { toNative } from '../native-helpers.js';
import { lines } from './library-app.js';

/** Packages that are a few lines of React over a page, written out as files of the project and converted with it. */

const phone = async (files: Record<string, string>, options: Partial<RenderOptions> = {}) => {
  const { files: out, diagnostics } = await toNative(files, 'App.tsx', { webViews: false });
  assert.deepEqual(lines(diagnostics).filter((one) => !one.startsWith('info ')), []);
  return render(out, { entry: 'App.tsx', component: 'App', ...options });
};

test('react-textarea-autosize grows from its least rows to its most, and is dressed as any textarea', needsKit, async () => {
  const screen = await phone({
    'App.tsx': `import Area, { type TextareaAutosizeProps } from 'react-textarea-autosize';
const more: TextareaAutosizeProps = { minRows: 2, maxRows: 5 };
export function App() { return <><Area {...more} aria-label="some" style={{ lineHeight: '20px', padding: 10, border: '1px solid red' }} /><Area aria-label="one" className="leading-5 placeholder:text-red-500" /></>; }`,
  });
  const box = (name: string): unknown[] => ['minHeight', 'maxHeight', 'height'].map((side) => screen.get({ name }).style[side]);
  assert.deepEqual([box('some'), box('one')], [[62, 122, undefined], [20, undefined, undefined]]);
  assert.match(String(screen.get({ name: 'one' }).props['placeholderTextColor']), /^#/);
  await screen.unmount();
});

test('js-cookie reads and writes what document.cookie holds, by the name of the cookie', needsKit, async () => {
  const saved = new Map([['cookie:side', `${Date.now() + 1e9} ${encodeURIComponent('left; or right')}`]]);
  const storage = {
    getAllKeys: async () => [...saved.keys()], multiGet: async (keys: string[]) => keys.map((key) => [key, saved.get(key) ?? null]),
    setItem: async (key: string, value: string) => void saved.set(key, value), removeItem: async (key: string) => void saved.delete(key),
  };
  const screen = await phone({
    'App.tsx': `import { useState } from 'react';
import Cookies from 'js-cookie';
export function App() {
  const [side, setSide] = useState(() => Cookies.get('side'));
  const read = () => setSide(Cookies.get('side') ?? 'none');
  return <div><p>{side}</p><p>{Object.keys(Cookies.get()).length} kept</p><button onClick={() => { Cookies.set('side', 'a b', { expires: 7 }); read(); }}>Set</button><button onClick={() => { Cookies.remove('side'); read(); }}>Remove</button></div>;
}`,
  }, { modules: { '@react-native-async-storage/async-storage': () => ({ __esModule: true, default: storage }) } });
  await screen.advance(20);
  assert.match(screen.text(), /left; or right\s*1 kept/);
  await screen.press('Set');
  assert.match(screen.text(), /a b\s*1 kept/);
  assert.match(saved.get('cookie:side') ?? '', /^\d{13} a%20b$/);
  await screen.press('Remove');
  assert.match(screen.text(), /none\s*0 kept/);
  assert.equal(saved.size, 0);
  await screen.unmount();
});

test('react-intersection-observer tells what is on the screen, once or each time', needsKit, async () => {
  let y = 5000;
  const screen = await phone({
    'App.tsx': `import { useState } from 'react';
import { InView, useInView } from 'react-intersection-observer';
export function App() {
  const { ref, inView } = useInView();
  const [first, isFirst] = useInView({ triggerOnce: true });
  const [told, setTold] = useState<boolean[]>([]);
  return <div><p ref={ref}>{inView ? 'here' : 'away'}</p><p ref={first}>{isFirst ? 'was' : 'never'}</p><InView as="section" onChange={(is) => setTold((all) => [...all, is])}><b>told {told.join(' ')}</b></InView><InView>{({ inView: is, ref: at }) => <i ref={at}>{is ? 'drawn' : 'hidden'}</i>}</InView></div>;
}`,
  }, { layout: () => ({ x: 0, y, width: 200, height: 40 }) });
  const seen = async (at: number): Promise<string> => {
    y = at;
    await screen.advance(250);
    return screen.text().replaceAll(/\s+/g, ' ').trim();
  };
  // a view that is away from the start is no news
  assert.equal(await seen(5000), 'away never told hidden');
  assert.equal(await seen(100), 'here was told true drawn');
  assert.equal(await seen(5000), 'away was told true false hidden');
  await screen.unmount();
});

/** The state of a form as formik keeps it, as much as these tests ask of it. */
const FORMIK = (react: any): Record<string, unknown> => {
  const Around = react.createContext(null);
  return {
    __esModule: true,
    useFormikContext: () => react.useContext(Around),
    Formik: ({ initialValues, validate, onSubmit, children }: any) => {
      const [values, setValues] = react.useState(initialValues);
      const [touched, setTouched] = react.useState({});
      const errors = validate(values);
      const form = {
        values, registerField: () => undefined, unregisterField: () => undefined,
        getFieldMeta: (name: string) => ({ error: errors[name], touched: touched[name as keyof typeof touched] }),
        getFieldProps: ({ name, type }: any) => ({
          name, value: values[name], ...(type === 'checkbox' ? { checked: !!values[name] } : {}),
          onChange: (e: any) => setValues((all: any) => ({ ...all, [e.target.name]: /checkbox/.test(e.target.type) ? e.target.checked : e.target.value })),
          onBlur: (e: any) => setTouched((all: any) => ({ ...all, [e.target.name]: true })),
        }),
        handleReset: () => setValues(initialValues), handleSubmit: (e: any) => { e?.preventDefault(); if (!Object.keys(errors).length) onSubmit(values); },
      };
      return react.createElement(Around.Provider, { value: form }, children);
    },
  };
};

test('the fields of formik are the controls of a phone, by the type each is given', needsKit, async () => {
  const sent: unknown[] = [];
  const screen = await phone({
    'App.tsx': `import { ErrorMessage, Field, Form, Formik, useFormikContext } from 'formik';
function Said() { const { values } = useFormikContext<any>(); return <p>{JSON.stringify(values)}</p>; }
const Loud = ({ field, form, ...rest }: any) => <input {...field} {...rest} />;
export function App({ onSend }: { onSend: (values: any) => void }) {
  return (
    <Formik initialValues={{ name: '', note: '', on: false, colour: 'red', town: 'York' }} validate={(v: any) => (v.name ? {} : { name: 'Say a name' })} onSubmit={onSend}>
      <Form className="grid gap-2">
        <Field name="name" aria-label="name" className="h-9 rounded border px-2" />
        <ErrorMessage name="name" component="p" className="text-red-600" />
        <Field as="textarea" name="note" aria-label="note" />
        <Field as="select" name="colour" aria-label="colour"><option value="red">Red</option><option value="blue">Blue</option></Field>
        <label><Field type="checkbox" name="on" />on</label>
        <Field name="town" component={Loud} aria-label="town" />
        <Said />
        <button type="submit">Send</button>
      </Form>
    </Formik>
  );
}`,
  }, { props: { onSend: (values: unknown) => void sent.push(values) }, modules: { formik: ({ React }: any) => FORMIK(React) } } as Partial<RenderOptions>);
  assert.equal(screen.get({ name: 'name' }).style['height'], 36);
  await screen.press('Send');
  assert.deepEqual(sent, []);
  await screen.fire({ name: 'name' }, 'onFocus');
  await screen.fire({ name: 'name' }, 'onBlur');
  assert.match(screen.text(), /Say a name/);
  await screen.type({ name: 'name' }, 'Ada');
  await screen.type({ name: 'note' }, 'two\nlines');
  await screen.press({ role: 'checkbox' });
  await screen.type({ name: 'town' }, 'Bath');
  assert.ok(!screen.text().includes('Say a name'));
  await screen.press('Send');
  assert.deepEqual(sent, [{ name: 'Ada', note: 'two\nlines', on: true, colour: 'red', town: 'YorkBath' }]);
  await screen.unmount();
});

test('an input that is handed its type is the control of that type', needsKit, async () => {
  const screen = await phone({
    'App.tsx': `import { useState } from 'react';
import { Labeled } from './labeled';
export function App() {
  const [on, setOn] = useState(false);
  const [open, setOpen] = useState(false);
  return <div>
    <Labeled label="Name" /><Labeled label="Word" type={open ? 'text' : 'password'} />
    <Labeled label="On" type="checkbox" checked={on} onChange={(e) => setOn(e.target.checked)} />
    <Labeled label="Share" type="range" defaultValue={20} /><Labeled label="Go" type="button" value="Go on" onClick={() => setOpen(true)} />
    <p>{on ? 'ticked' : 'empty'}</p></div>;
}`,
    'labeled.tsx': `import type { ComponentProps } from 'react';
import Field from './input';
export const Labeled = ({ label, ...rest }: ComponentProps<'input'> & { label: string }) => <label><span>{label}</span><Field {...rest} /></label>;`,
    'input.tsx': `import * as React from 'react';
const Input = React.forwardRef<HTMLInputElement, React.ComponentProps<'input'>>(({ className, type, ...props }, ref) => {
  return (
    <input type={type} className="h-10 px-3" ref={ref} {...props} />
  );
});
export default Input;`,
  });
  assert.equal(screen.get({ role: 'checkbox' }).type, 'Pressable');
  assert.equal(screen.get({ type: 'Slider' }).style['paddingHorizontal'] ?? 0, 0);
  await screen.press({ role: 'checkbox' });
  assert.match(screen.text(), /ticked/);
  assert.deepEqual(screen.findAll({ type: 'TextInput' }).map((field) => !!field.props['secureTextEntry']), [false, true]);
  await screen.press('Go on');
  assert.deepEqual(screen.findAll({ type: 'TextInput' }).map((field) => !!field.props['secureTextEntry']), [false, false]);
  await screen.unmount();
});

test('the lines of a message are those of the file, though an input was written more than once', needsKit, async () => {
  const { diagnostics } = await toNative({
    'App.tsx': `import type { ComponentProps } from 'react';
function Input({ type, ...props }: ComponentProps<'input'>) {
  return <input
    type={type}
    {...props}
  />;
}
export function App() { return <div><Input type="checkbox" />
  <video src="https://example.com/a.mp4" onStalled={() => undefined} /></div>; }`,
  }, 'App.tsx', { webViews: false });
  assert.deepEqual(diagnostics.filter((d) => /Stalled/.test(d.message)).map((d) => d.line), [9]);
});

test('an input whose type is written, in a component that takes none, is written once', needsKit, async () => {
  const { files, diagnostics } = await toNative({
    'App.tsx': `import { forwardRef, type InputHTMLAttributes } from 'react';
interface TickProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'type'> { label: string }
const Tick = forwardRef<HTMLInputElement, TickProps>(({ label, ...props }, ref) => <label><input ref={ref} type="checkbox" {...props} />{label}</label>);
export function App() { return <div><Tick label="Tea" defaultChecked /><Tick label="Milk" /></div>; }`,
  }, 'App.tsx', { webViews: false });
  assert.deepEqual(lines(diagnostics).filter((one) => !one.startsWith('info ')), []);
  assert.deepEqual(checkNative(files, { types: true }).findings.filter((f) => f.severity === 'error').map((f) => f.message), []);
  const code = files.find((f) => f.path === 'App.tsx')!.contents;
  assert.equal(code.match(/<\w*Checkbox\b/g)?.length, 1);
  assert.doesNotMatch(code, /props\.type/);
});
