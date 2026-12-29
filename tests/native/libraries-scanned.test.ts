import assert from 'node:assert/strict';
import { test } from 'node:test';
import { render } from '../../src/native-check/render/index.js';
import { tempProject } from '../helpers.js';
import { needsKit } from '../native.js';
import { toNative } from '../native-helpers.js';
import { lines, said } from './library-app.js';

/** A package no table knows: its own code says whether it asks for a page. */

const pack = (name: string, code: string, more: Record<string, string> = {}): Record<string, string> => ({
  [`node_modules/${name}/package.json`]: JSON.stringify({ name, version: '1.0.0', main: './index.js', types: './index.d.ts' }),
  [`node_modules/${name}/index.js`]: code,
  [`node_modules/${name}/index.d.ts`]: 'declare const all: any;\nexport default all;\nexport declare const use: any, Holder: any, read: any;\n',
  ...more,
});
const APP = `
import { useState } from 'react';
import { use, Holder } from 'tally';
export function App() { const [n, set] = useState(0); return <Holder><button onClick={() => set(use(n))}>Add</button><p>{n} in all</p></Holder>; }`;
const TALLY = `
export const use = (n) => n + 2;
export const Holder = ({ children }) => children;
export const read = () => document.title;`;

test('a package of plain code is not doubted, and runs', needsKit, async () => {
  const files = { 'App.tsx': APP, ...pack('tally', TALLY) };
  const project = tempProject(files);
  try {
    const { files: out, diagnostics } = await toNative(files, 'App.tsx', { webViews: false });
    assert.deepEqual(lines(diagnostics), []);
    const screen = await render(out, { entry: 'App.tsx', component: 'App', project: { root: project.dir } });
    await screen.press('Add');
    assert.match(screen.text(), /2 in all/);
    await screen.unmount();
  } finally {
    project.remove();
  }
});

test('one that asks for a page is, whichever way it asks', needsKit, async () => {
  const ways: [string, string][] = [
    ['a name of the browser', "exports.use = () => document.title;"],
    ['by way of the window', "exports.use = () => typeof window !== 'undefined' ? window.innerWidth : 0;"],
    ['by a name for the window', "const root = globalThis; exports.use = () => root.localStorage.getItem('n');"],
    ['an element it is handed', "exports.use = (ref) => ref.current.getBoundingClientRect().width;"],
    ['an element it draws', "const React = require('react'); exports.use = () => React.createElement('div');"],
    ['another package', "const { createPortal } = require('react-dom'); exports.use = () => createPortal;"],
    ['as it is loaded', "const wide = matchMedia('(min-width: 40em)').matches; exports.use = () => wide;"],
    ['code it makes', "exports.use = () => new Function('return 1')();"],
    ['a file of Node', "const fs = require('node:fs'); exports.use = () => fs.readFileSync('n');"],
  ];
  for (const [way, code] of ways) {
    const messages = await said({ 'App.tsx': APP.replace(', Holder', '').replaceAll(/<\/?Holder>/g, '').replace('return ', 'return <div>').replace('</p>;', '</p></div>;'), ...pack('tally', code) });
    assert.ok(messages.some((m) => m.includes('Nothing is known of "tally"')), `${way}: ${messages.join('\n')}`);
  }
});

test('what a file does not take of a package says nothing of it, and one that is not there is doubted', needsKit, async () => {
  const doubts = async (name: string, files: Record<string, string>): Promise<boolean> => (await said({ 'App.tsx': `import { ${name} } from 'tally';\nexport function App() { return <p>{String(${name}(1))}</p>; }`, ...files })).some((m) => m.includes('Nothing is known'));
  assert.deepEqual([await doubts('use', pack('tally', TALLY)), await doubts('read', pack('tally', TALLY)), await doubts('use', {})], [false, true, true]);
});
