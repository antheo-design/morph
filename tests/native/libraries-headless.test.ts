import assert from 'node:assert/strict';
import { test } from 'node:test';
import { needsKit } from '../native.js';
import { run, type Ran } from './library-app.js';

/** Headless UI, as its first and its second version are written: what opens, what is picked, and what the classes for a state do. */

const loud = (screen: Ran): string[] => screen.said.filter((one) => !one.startsWith('info'));

test('a menu of version 1 opens, tells its items when they are active, and closes when one is pressed', needsKit, async () => {
  const screen = await run(`
import { Fragment, useState } from 'react';
import { Menu, Transition } from '@headlessui/react';
export function App() {
  const [did, setDid] = useState('nothing');
  return (
    <div>
      <p>did {did}</p>
      <Menu as="div" className="relative inline-block text-left">
        <Menu.Button className="rounded px-4 py-2">Options</Menu.Button>
        <Transition as={Fragment} enter="transition ease-out duration-100" enterFrom="opacity-0 scale-95" enterTo="opacity-100 scale-100" leave="transition ease-in duration-75" leaveFrom="opacity-100" leaveTo="opacity-0">
          <Menu.Items className="absolute right-0 mt-2 w-56 rounded bg-white">
            <Menu.Item>{({ active }) => <button className={active ? 'bg-violet-500' : 'bg-white'} onClick={() => setDid('edit')}>Edit</button>}</Menu.Item>
            <Menu.Item disabled><button onClick={() => setDid('remove')}>Remove</button></Menu.Item>
          </Menu.Items>
        </Transition>
      </Menu>
    </div>
  );
}`);
  assert.deepEqual(loud(screen), []);
  assert.doesNotMatch(screen.text(), /Edit/);
  await screen.press('Options');
  assert.match(screen.text(), /Edit/);
  await screen.press('Edit');
  await screen.advance(400);
  assert.match(screen.text(), /did edit/);
  assert.doesNotMatch(screen.text(), /Remove/, 'it closed');
  await screen.unmount();
});

test('a dialog of version 1 in transitions opens, is named by its title, and the back button closes it', needsKit, async () => {
  const screen = await run(`
import { Fragment, useState } from 'react';
import { Dialog, Transition } from '@headlessui/react';
export function App() {
  const [isOpen, setOpen] = useState(false);
  return (
    <div>
      <button onClick={() => setOpen(true)}>Pay</button>
      <Transition appear show={isOpen} as={Fragment}>
        <Dialog as="div" className="relative z-10" onClose={() => setOpen(false)}>
          <Transition.Child as={Fragment} enter="ease-out duration-300" enterFrom="opacity-0" enterTo="opacity-100" leave="ease-in duration-200" leaveFrom="opacity-100" leaveTo="opacity-0">
            <div className="fixed inset-0 bg-black/25" />
          </Transition.Child>
          <div className="fixed inset-0 overflow-y-auto">
            <div className="flex min-h-full items-center justify-center p-4">
              <Dialog.Panel className="w-full max-w-md rounded-2xl bg-white p-6">
                <Dialog.Title as="h3">Payment done</Dialog.Title>
                <button onClick={() => setOpen(false)}>Got it</button>
              </Dialog.Panel>
            </div>
          </div>
        </Dialog>
      </Transition>
    </div>
  );
}`);
  assert.deepEqual(loud(screen), []);
  await screen.press('Pay');
  assert.match(screen.text(), /Payment done/);
  assert.ok(screen.findAll({ role: 'dialog' }).length > 0);
  await screen.press('Got it');
  await screen.advance(600);
  assert.doesNotMatch(screen.text(), /Payment done/);
  await screen.press('Pay');
  await screen.back();
  await screen.advance(600);
  assert.doesNotMatch(screen.text(), /Payment done/);
  await screen.unmount();
});

test('tabs, a switch and a disclosure tell their classes and their children what they are', needsKit, async () => {
  const screen = await run(`
import { useState } from 'react';
import { Disclosure, DisclosureButton, DisclosurePanel, Switch, Tab, TabGroup, TabList, TabPanel, TabPanels } from '@headlessui/react';
export function App() {
  const [on, setOn] = useState(false);
  return (
    <div>
      <TabGroup>
        <TabList className="flex gap-4">
          {['Recent', 'Popular'].map((name) => <Tab key={name} className={({ selected }) => (selected ? 'bg-red-500' : 'bg-white')}>{name}</Tab>)}
        </TabList>
        <TabPanels><TabPanel>first panel</TabPanel><TabPanel>second panel</TabPanel></TabPanels>
      </TabGroup>
      <Switch checked={on} onChange={setOn} aria-label="Sound" className="h-7 w-14 bg-gray-500 data-checked:bg-blue-500"><span className="size-5" /></Switch>
      <Disclosure>
        {({ open }) => (<><DisclosureButton>{open ? 'Less' : 'More'}</DisclosureButton><DisclosurePanel>the answer</DisclosurePanel></>)}
      </Disclosure>
    </div>
  );
}`);
  assert.deepEqual(loud(screen), []);
  const look = (query: Parameters<Ran['find']>[0]): unknown => screen.find(query)?.style.backgroundColor;
  const picked = look({ role: 'tab', name: 'Recent' });
  assert.notEqual(picked, look({ role: 'tab', name: 'Popular' }));
  assert.match(screen.text(), /first panel/);
  await screen.press({ role: 'tab', name: 'Popular' });
  assert.equal(look({ role: 'tab', name: 'Popular' }), picked);
  assert.match(screen.text(), /second panel/);
  assert.doesNotMatch(screen.text(), /first panel/);
  const off = look({ role: 'switch' });
  await screen.press({ role: 'switch' });
  assert.equal(screen.find({ role: 'switch' })?.states.checked, true);
  assert.notEqual(look({ role: 'switch' }), off);
  await screen.press('More');
  assert.match(screen.text(), /the answer/);
  await screen.press('Less');
  assert.doesNotMatch(screen.text(), /the answer/);
  await screen.unmount();
});

test('a listbox and a combobox of version 2 pick, and a combobox narrows its options to what is typed', needsKit, async () => {
  const screen = await run(`
import { useState } from 'react';
import { Combobox, ComboboxButton, ComboboxInput, ComboboxOption, ComboboxOptions, Listbox, ListboxButton, ListboxOption, ListboxOptions } from '@headlessui/react';
const people = [{ id: 1, name: 'Tom' }, { id: 2, name: 'Wade' }];
export function App() {
  const [one, setOne] = useState(people[0]);
  const [query, setQuery] = useState('');
  const [two, setTwo] = useState<(typeof people)[number] | null>(null);
  const found = query === '' ? people : people.filter((p) => p.name.toLowerCase().includes(query.toLowerCase()));
  return (
    <div>
      <Listbox value={one} onChange={setOne}>
        <ListboxButton className="block w-full">chosen {one.name}</ListboxButton>
        <ListboxOptions anchor="bottom" className="w-(--button-width) bg-white p-1">
          {people.map((p) => <ListboxOption key={p.id} value={p} className="px-3 data-selected:bg-blue-500">{p.name}</ListboxOption>)}
        </ListboxOptions>
      </Listbox>
      <Combobox value={two} onChange={(value) => setTwo(value)} onClose={() => setQuery('')}>
        <ComboboxInput aria-label="Who" displayValue={(p: { name: string } | null) => p?.name ?? ''} onChange={(event) => setQuery(event.target.value)} />
        <ComboboxButton>Show</ComboboxButton>
        <ComboboxOptions anchor="bottom">{found.map((p) => <ComboboxOption key={p.id} value={p}>{p.name}</ComboboxOption>)}</ComboboxOptions>
      </Combobox>
      <p>took {two ? two.name : 'nobody'}</p>
    </div>
  );
}`);
  assert.deepEqual(loud(screen), []);
  await screen.press('chosen Tom');
  await screen.press({ role: 'option', name: 'Wade' });
  assert.match(screen.text(), /chosen Wade/);
  assert.equal(screen.findAll({ role: 'option' }).length, 0, 'it closed');
  await screen.type({ role: 'combobox' }, 'to');
  assert.deepEqual(screen.findAll({ role: 'option' }).map((o) => o.name), ['Tom']);
  await screen.press({ role: 'option', name: 'Tom' });
  assert.match(screen.text(), /took Tom/);
  await screen.unmount();
});

test('a field names its control, a checkbox and radios of version 2 hold what was picked, a popover closes from inside', needsKit, async () => {
  const screen = await run(`
import { useState } from 'react';
import { Checkbox, Field, Input, Label, Popover, PopoverButton, PopoverPanel, Radio, RadioGroup } from '@headlessui/react';
export function App() {
  const [yes, setYes] = useState(false);
  const [plan, setPlan] = useState('small');
  return (
    <div>
      <Field><Label>Street</Label><Input className="border px-3" /></Field>
      <Checkbox checked={yes} onChange={setYes} aria-label="News" className="size-4 bg-white data-checked:bg-blue-500" />
      <RadioGroup value={plan} onChange={setPlan} aria-label="Plan">{['small', 'large'].map((p) => <Radio key={p} value={p}><p>{p}</p></Radio>)}</RadioGroup>
      <p>plan {plan}</p>
      <Popover className="relative"><PopoverButton>Solutions</PopoverButton><PopoverPanel className="absolute mt-2 bg-white">{({ close }) => <button onClick={() => close()}>Leave</button>}</PopoverPanel></Popover>
    </div>
  );
}`);
  assert.deepEqual(loud(screen), []);
  assert.equal(screen.find({ role: 'textbox' })?.name, 'Street');
  const white = screen.find({ role: 'checkbox' })?.style.backgroundColor;
  await screen.press({ role: 'checkbox' });
  assert.equal(screen.find({ role: 'checkbox' })?.states.checked, true);
  assert.notEqual(screen.find({ role: 'checkbox' })?.style.backgroundColor, white);
  await screen.press({ role: 'radio', name: 'large' });
  assert.match(screen.text(), /plan large/);
  await screen.press('Solutions');
  await screen.press('Leave');
  assert.doesNotMatch(screen.text(), /Leave/);
  await screen.unmount();
});
