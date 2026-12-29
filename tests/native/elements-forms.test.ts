import assert from 'node:assert/strict';
import { test } from 'node:test';
import { converted } from './converted.js';
import { run } from './library-app.js';
import { needsKit, shown } from './shown.js';

test('a field that only shows a value and hands on what is typed is React Native\'s own TextInput', async () => {
  const c = await converted(`
import { useState } from 'react';
export function A() {
  const [name, setName] = useState('');
  return <input type="email" value={name} onChange={(e) => setName(e.target.value)} placeholder="Name" aria-label="Email" />;
}
export function B() {
  const [note, setNote] = useState('');
  return <textarea value={note} onChange={(e) => setNote(e.currentTarget.value.trim())} rows={4} />;
}
export function C({ onChange }: { onChange: (e: React.ChangeEvent<HTMLInputElement>) => void }) { return <input value="a" onChange={onChange} />; }`);
  // an address is typed without capitals and corrections
  c.is('A', '<TextInput inputMode="email" autoCapitalize="none" autoCorrect={false} value={name} placeholder="Name" aria-label="Email" onChangeText={setName}/>');
  c.is('B', '<TextInput multiline textAlignVertical="top" value={note} rows={4} onChangeText={(text) => setNote(text.trim())}/>');
  // a handler from elsewhere may read anything of its event
  c.is('C', '<TextField value="a" onChange={onChange}/>');
});

test('each type of input is the control it is on a phone', async () => {
  const c = await converted(`
export function A({ on, turn }: { on: boolean; turn: (on: boolean) => void }) { return <input type="checkbox" checked={on} onChange={(e) => turn(e.target.checked)} />; }
export function B() { return <div><input type="radio" name="size" value="s" defaultChecked /><input type="radio" name="size" value="m" /></div>; }
export function C() { return <input type="range" min={0} max={10} step={2} defaultValue={4} />; }
export function D() { return <input type="date" min="2026-01-01" />; }
export function E() { return <input type="file" accept="image/*" multiple />; }
export function F() { return <input type="file" accept=".pdf" />; }
export function G() { return <input type="hidden" name="token" value="x" />; }
export function H() { return <input type="submit" value="Send" />; }
export function I() { return <input type="number" required min={1} name="count" />; }`);
  c.is('A', '<Checkbox checked={on} onChange={(e) => turn(e.target.checked)}/>');
  c.is('B', '<View><Radio name="size" value="s" defaultChecked/><Radio name="size" value="m"/></View>');
  c.is('C', '<Range min={0} max={10} step={2} defaultValue={4}/>');
  // the type of a date says which picker it is
  c.is('D', '<DateField type="date" min="2026-01-01"/>');
  // only pictures: the photo library, not the files
  c.is('E', '<FileField accept="image/*" multiple pick={pickPhotos}/>');
  c.is('F', '<FileField accept=".pdf" pick={pickDocuments}/>');
  c.is('G', '<Hidden name="token" value="x"/>');
  // its value is what it says and what it sends
  c.is('H', '<Button type="submit" value="Send">Send</Button>');
  c.is('I', '<TextField type="number" required min={1} name="count"/>');
});

test('a form, its fields, its labels and its buttons work together as in a browser', async () => {
  const c = await converted(`
import type { FormEvent } from 'react';
export function A({ send }: { send: (data: FormData) => void }) {
  const submit = (e: FormEvent<HTMLFormElement>) => { e.preventDefault(); send(new FormData(e.currentTarget)); };
  return (
    <form onSubmit={submit}>
      <label htmlFor="name">Name</label>
      <input id="name" name="name" required />
      <label><input type="checkbox" name="terms" /> I agree</label>
      <button>Send</button>
      <button type="button" onClick={() => {}}>Cancel</button>
    </form>
  );
}
export function Out() { return <button onClick={() => {}}>Alone</button>; }`);
  c.does('A', 'const submit = (e: SubmitEvent) => { e.preventDefault(); send(formData(e.currentTarget)); };');
  // a label takes its words as they are: they name the control inside it too
  c.is('A', `<Form onSubmit={submit}>
    <Text onPress={pressLabel('name')}>Name</Text>
    <TextField aria-label="Name" id="name" name="name" required/>
    <Label><Checkbox name="terms"/> I agree</Label>
    <Button>Send</Button>
    <Pressable role="button" onPress={() => {}}><Text>Cancel</Text></Pressable>
  </Form>`);
  // a button without a type sends the form around it, and this file has one
  c.is('Out', '<Button onClick={() => {}}>Alone</Button>');
  assert.deepEqual(c.diagnostics.map((d) => d.code), []);
});

test('a select keeps its options as data; what stands around them stays', async () => {
  const c = await converted(`
export function A({ tone, pick, tones }: { tone: string; pick: (t: string) => void; tones: string[] }) {
  return (
    <select value={tone} onChange={(e) => pick(e.target.value)}>
      <option value="">None</option>
      <optgroup label="All">{tones.map((t) => <option key={t} value={t}>{t}</option>)}</optgroup>
    </select>
  );
}`);
  c.is('A', `<Select value={tone} onChange={(e) => pick(e.target.value)}>
    <Option value="">None</Option>
    <OptionGroup label="All">{tones.map((t) => <Option key={t} value={t}>{t}</Option>)}</OptionGroup>
  </Select>`);
});

test('what a field cannot do on a phone is said where it is written', async () => {
  const c = await converted(`
export function A() {
  return (
    <div>
      <input type="color" />
      <input list="towns" />
      <datalist id="towns"><option value="Oslo" /></datalist>
      <input type="image" src="/go.png" alt="Go" />
    </div>
  );
}`);
  assert.deepEqual(c.said('native-color-field'), ['warning 5']);
  assert.deepEqual(c.said('native-element'), ['warning 7', 'warning 8']);
  c.is('A', '<View><TextField type="color"/><TextField/><Button type="image">Go</Button></View>');
});

test('a button does what it says itself: another action, a form elsewhere, no checks', needsKit, async () => {
  const calls: string[] = [];
  const app = await shown(`
export function App({ onAct }: { onAct: (what: string) => void }) {
  return (
    <div>
      <form action={(fd: FormData) => onAct('save ' + String(fd.get('title')))}>
        <input name="title" aria-label="Title" defaultValue="Doc" />
        <button type="submit" formAction={(fd: FormData) => onAct('publish ' + String(fd.get('title')))}>Publish</button>
        <button>Save</button>
      </form>
      <form id="profile" onSubmit={(e) => { e.preventDefault(); onAct('profile ' + String(new FormData(e.currentTarget).get('name') || 'nobody')); }}>
        <input name="name" aria-label="Name" required />
      </form>
      <button type="submit" form="profile">Save changes</button>
      <button form="profile" formNoValidate>Save anyway</button>
      <button type="button" form="profile">Nothing</button>
    </div>
  );
}`, { props: { onAct: (what: string) => void calls.push(what) } });
  for (const name of ['Publish', 'Save', 'Save changes', 'Save anyway', 'Nothing']) await app.screen.press(name);
  await app.screen.type('Name', 'Ann');
  await app.screen.press('Save changes');
  // the empty name is required, so the first `Save changes` stops at it
  assert.deepEqual(calls, ['publish Doc', 'save Doc', 'profile nobody', 'profile Ann']);
  assert.deepEqual(app.said, []);
});

test('a popover of the browser and a field that names another form are not dropped in silence', async () => {
  const c = await converted(`
export function A() {
  return (
    <div>
      <button popoverTarget="menu">Menu</button>
      <div popover="auto" id="menu">Open</div>
      <input name="city" form="address" />
      <button formMethod="dialog">Close</button>
    </div>
  );
}`);
  assert.deepEqual(c.said('native-popover'), ['error 5', 'error 6']);
  assert.deepEqual(c.said('native-form'), ['warning 7', 'warning 8']);
});

test('a field is told what is pasted into it, and one that takes it apart itself keeps the text out', needsKit, async () => {
  const calls: string[] = [];
  const app = await shown(`
import { useState, type ClipboardEvent } from 'react';
export function App({ onAct }: { onAct: (what: string) => void }) {
  const [code, setCode] = useState('');
  const [note, setNote] = useState('');
  const spread = (e: ClipboardEvent<HTMLInputElement>) => {
    e.preventDefault();
    setCode(e.clipboardData.getData('text').replace(/\\D/g, ''));
  };
  return (
    <div onPaste={() => onAct('around')}>
      <input aria-label="Code" maxLength={1} value={code.slice(0, 1)} onChange={(e) => setCode(e.target.value)} onPaste={spread} />
      <p>{code}</p>
      <input aria-label="Note" maxLength={5} value={note} onChange={(e) => setNote(e.target.value)} onPaste={(e) => onAct('note ' + e.clipboardData.getData('text/plain'))} />
      <p>{'note ' + note}</p>
    </div>
  );
}`, { props: { onAct: (what: string) => void calls.push(what) } });
  assert.deepEqual(app.said, []);
  await app.screen.paste('Code', '123-456');
  assert.match(app.screen.text(), /123456/);
  await app.screen.type('Note', 'ab');
  await app.screen.type('Note', '\u{1F600}');
  assert.deepEqual(calls, ['around']);
  await app.screen.paste('Note', 'cdef');
  // it is told all of what was pasted, and takes as much as it holds
  assert.deepEqual(calls, ['around', 'note cdef', 'around']);
  assert.match(app.screen.text(), /note ab\u{1F600}c(?!d)/u);
});

test('a handler for what is pasted where nothing is typed in is told', async () => {
  const c = await converted(`
export function A({ take }: { take: () => void }) { return <div onPaste={take}>Drop it here</div>; }
export function B({ take }: { take: () => void }) { return <div onPaste={take}><input name="a" /></div>; }`);
  assert.deepEqual(c.said('native-event'), ['warning 2']);
});

test('a form with an action says that it is being sent, keeps what is given, and starts anew when all is done', needsKit, async () => {
  const app = await shown(`
import { useActionState, useState } from 'react';
import { useFormState, useFormStatus } from 'react-dom';
const wait = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));
function Send() {
  const { pending, data, method } = useFormStatus();
  return <button disabled={pending}>{pending ? 'Sending ' + String(data?.get('title')) + ' by ' + method : 'Send'}</button>;
}
export function App() {
  const [said, action, busy] = useActionState(async (before: string, data: FormData) => {
    await wait(300);
    return before + String(data.get('title')) + String(data.get('kind')) + ' ';
  }, '');
  const [count, add] = useFormState((n: number, _data: FormData) => n + 1, 0);
  const [kind, setKind] = useState('a');
  return (
    <div>
      <form action={action} aria-busy={busy}>
        <input name="title" aria-label="Title" defaultValue="Doc" />
        <input name="kind" aria-label="Kind" value={kind} onChange={(e) => setKind(e.target.value)} />
        <Send />
      </form>
      <form action={add}><button>Add</button></form>
      <p>{busy ? 'busy' : 'rest'} {said}{count}</p>
    </div>
  );
}`);
  assert.deepEqual(app.said, []);
  const field = (name: string): unknown => app.screen.get({ role: 'textbox', name }).props['value'];
  await app.screen.type('Title', 'Plan');
  await app.screen.type('Kind', 'b');
  await app.screen.press('Send');
  assert.equal(app.screen.get({ role: 'button', name: 'Sending DocPlan by get' }).props['disabled'], true);
  assert.match(app.screen.text(), /busy/);
  assert.equal(field('Title'), 'DocPlan');
  await app.screen.advance(400);
  assert.match(app.screen.text(), /rest\s*DocPlanab 0/);
  assert.equal(app.screen.get({ role: 'button', name: 'Send' }).props['disabled'], false);
  assert.deepEqual([field('Title'), field('Kind')], ['Doc', 'ab']);
  await app.screen.press('Send');
  await app.screen.advance(400);
  await app.screen.press('Add');
  assert.match(app.screen.text(), /rest\s*DocPlanab Docab 1/);
  assert.deepEqual(app.screen.log, []);
});

test('what the action of a form throws goes to the error boundary around it', needsKit, async () => {
  const app = await shown(`
import { Component, type ReactNode } from 'react';
class Catch extends Component<{ children: ReactNode }, { said: string }> {
  state = { said: '' };
  static getDerivedStateFromError(error: Error) { return { said: error.message }; }
  render() { return this.state.said ? <p>Caught: {this.state.said}</p> : this.props.children; }
}
export function App() {
  return <Catch><form action={async () => { await Promise.resolve(); throw new Error('no line'); }}><button>Send</button></form></Catch>;
}`);
  await app.screen.press('Send');
  await app.screen.advance(10);
  assert.match(app.screen.text(), /Caught:\s*no line/);
});

test('a code field draws its slots with `render`, and changes what is pasted into it', needsKit, async () => {
  const app = await shown(`
import { useState } from 'react';
import { OTPInput } from 'input-otp';
export function App() {
  const [code, setCode] = useState('');
  return (
    <div>
      <OTPInput aria-label="Code" maxLength={4} value={code} onChange={setCode} placeholder="0000" pasteTransformer={(text) => text.replaceAll('-', '')}
        render={({ slots }) => <div className="flex">{slots.map((slot, i) => <span key={i} className="border">{slot.char ?? slot.placeholderChar}</span>)}</div>} />
      <p>is {code}</p>
    </div>
  );
}`);
  assert.deepEqual(app.said, []);
  assert.match(app.screen.text(), /0\s*0\s*0\s*0/);
  await app.screen.paste({ role: 'textbox', name: 'Code' }, '12-34');
  assert.match(app.screen.text(), /1\s*2\s*3\s*4\s*is 1234/);
});

test('the button of a file field has the padding its style asks for, on every side', needsKit, async () => {
  const screen = await run({
    'App.tsx': `import './app.css'; export function App() { return <main><input type="file" className="all" /><input type="file" className="one" /><input type="file" /></main>; }`,
    'app.css': '.all::file-selector-button { padding: 16px } .one::file-selector-button { padding-left: 20px }',
  });
  const room = screen.findAll({ type: 'Text', text: 'Choose file' }).map(({ style: { padding, paddingVertical, paddingHorizontal, paddingLeft } }) => [padding, paddingVertical, paddingHorizontal, paddingLeft]);
  assert.deepEqual(room, [[16, undefined, undefined, undefined], [undefined, 4, 8, 20], [undefined, 4, 8, undefined]]);
  await screen.unmount();
});
