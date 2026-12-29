import { test } from 'node:test';
import assert from 'node:assert/strict';
import { render, type Screen } from '../../src/native-check/render/index.js';
import { needsKit } from '../native.js';
import { toNative } from '../native-helpers.js';
import { converted } from './converted.js';

/** What a control is called, and what a field of numbers takes. */

test('a control has the words of the label that names it by its id', async () => {
  const { is } = await converted(`
    import { useId } from 'react';
    export function Field({ label, error, ...props }: { label: string; error?: string }) {
      const id = useId();
      return <div><label htmlFor={id}>{label}</label><input id={id} {...props} /></div>;
    }
    export function Plain() { return <div><label htmlFor="city">City <b>name</b></label><select id="city"><option>Oslo</option></select></div>; }
    export function Own() { return <div><label htmlFor="zip">Zip</label><input id="zip" aria-label="Post code" /></div>; }
  `);
  // before the spread, which may bring a name of its own
  is('Field', '<View><Text onPress={pressLabel(id)}>{label}</Text><TextField aria-label={label} id={id} {...props} /></View>');
  is('Plain', `<View><Text onPress={pressLabel('city')}>City <Text>name</Text></Text><Select aria-label="City name" id="city"><Option>Oslo</Option></Select></View>`);
  is('Own', `<View><Text onPress={pressLabel('zip')}>Zip</Text><TextField id="zip" aria-label="Post code" /></View>`);
});

test('a label whose control is in another component tells it its words when it runs', async () => {
  const { is } = await converted(`
    function Input(props: { id?: string }) { return <input {...props} />; }
    export function Form() { return <div><label htmlFor="email">Email</label><Input id="email" /></div>; }
  `);
  is('Form', '<View><Label htmlFor="email">Email</Label><Input id="email" /></View>');
});

/** The output of one file, running in the render check with the real React Native. */
async function shown(source: string, component: string): Promise<Screen> {
  const { files } = await toNative({ 'src.tsx': source });
  return render(files, { component, entry: 'src.tsx' });
}

test('the words of a label reach its control by id, change with the label and go with it', needsKit, async () => {
  const screen = await shown(`
    import { useState } from 'react';
    function Input(props: { id?: string }) { return <input {...props} />; }
    export function Form() {
      const [n, setN] = useState(0);
      return <div>{n < 2 && <label htmlFor="email">{n ? 'Work email' : 'Email'}</label>}<Input id="email" /><Input id="other" /><button onClick={() => setN(n + 1)}>Next</button></div>;
    }
  `, 'Form');
  const names = (): (string | null)[] => screen.findAll({ role: 'textbox' }).map((field) => field.name);
  assert.deepEqual(names(), ['Email', null]);
  await screen.press('Next');
  assert.deepEqual(names(), ['Work email', null]);
  await screen.press('Next');
  assert.deepEqual(names(), [null, null]);
});

test('a field of numbers takes no letters, and keeps what is typed while it says the number it holds', needsKit, async () => {
  const screen = await shown(`
    import { useState } from 'react';
    export function Price() {
      const [n, setN] = useState(0);
      const [heard, setHeard] = useState('');
      return <div><input type="number" aria-label="Price" value={n || ''} onChange={(e) => { setN(Number(e.target.value)); setHeard(heard + '[' + e.target.value + ']'); }} /><p>{n} {heard}</p></div>;
    }
  `, 'Price');
  const value = (): unknown => screen.find({ role: 'textbox' })?.value;
  await screen.type('Price', '1a.5');
  assert.equal(value(), '1.5');
  assert.equal(screen.text(), '1.5 [1][1.][1.5]');
  // a keyboard with a comma for the point, and a minus that is no number yet
  await screen.type('Price', '\b\b\b2,5');
  assert.equal(value(), '2.5');
  await screen.type('Price', '\b\b\b-');
  assert.equal(value(), '-');
  assert.match(screen.text(), /^0 .*\[\]$/);
});

test('a progress bar whose value is no number is empty', needsKit, async () => {
  const screen = await shown("export function Bar({ value = NaN }: { value?: number }) { return <progress value={value} max={10} aria-label=\"Done\" />; }", 'Bar');
  assert.equal(screen.find({ role: 'progressbar' })?.value, 0);
});
