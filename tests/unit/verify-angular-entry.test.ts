/**
 * verify's Angular page script passes text children the way a parent template writes them: bound to the `children`
 * input when the component declares one, projected as content otherwise. The choice is read from Angular's own
 * component metadata at run time; without children the script neither reads the metadata nor imports it.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { angularEntry, type BundleRequest } from '../../src/verify/bundle.js';

const request = (children: string | null, unmount = false): BundleRequest => ({
  framework: 'angular',
  file: '/out/comic-text.ts',
  exportName: 'ComicText',
  props: { fontSize: 5 },
  children,
  outDir: '/out',
  project: { root: '/proj', aliases: {}, exact: {} },
  nextFonts: [],
  unmount,
});

test('Angular entry with text children: bound to a declared children input, projected otherwise', () => {
  const entry = angularEntry(request('Pow'));
  assert.match(entry, /^import \{ createComponent, provideZonelessChangeDetection, reflectComponentType \} from '@angular\/core';/);
  assert.ok(entry.includes(`const children = "Pow";`));
  // the component's declared inputs, by the name a template binds
  assert.ok(entry.includes(`const takesChildren = reflectComponentType(C)?.inputs.some((input) => input.templateName === 'children') ?? false;`));
  // a component that takes the text as an input gets no projected content, and the text is set with the other inputs
  assert.ok(entry.includes(`projectableNodes: takesChildren ? [] : [[document.createTextNode(children)]] }`));
  assert.ok(entry.includes(`Object.entries({ ...{"fontSize":5}, ...(takesChildren ? { children } : {}) })`));
  // inputs are set before the first change detection, so a required children input has its value (no NG0950)
  assert.ok(entry.indexOf('ref.setInput(key, value)') < entry.indexOf('ref.changeDetectorRef.detectChanges()'));
  assert.ok(!entry.includes('__morphUnmount'));
});

test('Angular entry without children: no projection and no children metadata read; unmount destroys the component, then the app', () => {
  const entry = angularEntry(request(null, true));
  assert.match(entry, /^import \{ createComponent, provideZonelessChangeDetection, reflectComponentType \} from '@angular\/core';/);
  // (M5: the only metadata read: the selector's tag, so a component selected on its root element (`button[uiX]`) is
  // mounted on an element of that tag)
  assert.ok(entry.includes(`const host = document.createElement(/^([a-z][a-z0-9]*)\\[/.exec(reflectComponentType(C)?.selector ?? '')?.[1] ?? 'div');`));
  assert.equal(entry.split('reflectComponentType(C)').length - 1, 1);
  assert.ok(!entry.includes('takesChildren'));
  assert.ok(entry.includes('projectableNodes: [] }'));
  assert.ok(entry.includes(`Object.entries({"fontSize":5})`));
  assert.ok(entry.includes('window.__morphUnmount = () => { ref.destroy(); app.destroy(); };'));
  assert.ok(entry.indexOf('__morphUnmount') < entry.indexOf('window.__morphReady = true;'));
});
