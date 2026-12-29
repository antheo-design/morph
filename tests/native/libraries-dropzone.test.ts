import assert from 'node:assert/strict';
import { test } from 'node:test';
import { needsKit } from '../native.js';
import { checked, lines, run } from './library-app.js';

/** `react-dropzone`: the box of files is pressed, and what is chosen goes through the same checks. */

const APP = `
import { useState } from 'react';
import { useDropzone, type FileRejection } from 'react-dropzone';
export function App() {
  const [told, setTold] = useState('nothing yet');
  const { getRootProps, getInputProps, isDragActive, acceptedFiles, open } = useDropzone({
    accept: { 'image/*': [] },
    maxSize: 1000,
    onDrop: (accepted: File[], rejected: FileRejection[]) => setTold(accepted.length + ' in, ' + rejected.map(({ file, errors }) => file.name + ' ' + errors[0]?.code).join()),
  });
  return (
    <div>
      <div {...getRootProps({ className: 'rounded-lg border-2 border-dashed p-6' })}>
        <input {...getInputProps()} />
        {isDragActive ? <p>Drop it</p> : <p>Choose pictures</p>}
      </div>
      <p>{told}</p>
      <ul>{acceptedFiles.map((file) => <li key={file.name}>{file.name}</li>)}</ul>
      <button onClick={open}>Browse</button>
    </div>
  );
}`;
const assets = [
  { name: 'cat.png', size: 500, mimeType: 'image/png', lastModified: 0, uri: 'file:///cat.png' },
  { name: 'dog.png', size: 5000, mimeType: 'image/png', lastModified: 0, uri: 'file:///dog.png' },
];

test('a press on the box asks for files, and what is too large is turned away with its reason', needsKit, async () => {
  const asked: unknown[] = [];
  const screen = await run(APP, { answers: { 'expo-document-picker.getDocumentAsync': (options: unknown) => (asked.push(options), { canceled: false, assets }) } });
  assert.deepEqual(screen.said.filter((one) => !one.startsWith('info')), []);
  assert.match(screen.said.join('\n'), /Nothing is dropped on a phone/);
  await screen.press('Choose pictures');
  assert.match(screen.text(), /1 in, dog\.png file-too-large/);
  assert.match(screen.text(), /cat\.png/);
  assert.match(JSON.stringify(asked), /image\/\*/);
  await screen.press('Browse');
  assert.equal(asked.length, 2);
  await screen.unmount();
});

test('the box keeps its look, and the output of a dropzone has no type errors', needsKit, async () => {
  const { diagnostics, files } = await checked(APP);
  assert.deepEqual(lines(diagnostics).filter((one) => !one.startsWith('info')), []);
  const code = files.find((file) => file.path === 'App.tsx')?.contents ?? '';
  assert.match(code, /borderStyle: 'dashed'/);
  assert.doesNotMatch(code, /getInputProps/);
});

test('nothing asks for files while the dropzone is disabled', needsKit, async () => {
  let asked = 0;
  const screen = await run(APP.replace('maxSize: 1000,', 'maxSize: 1000, disabled: true,'), { answers: { 'expo-document-picker.getDocumentAsync': () => (asked++, { canceled: true, assets: null }) } });
  await screen.press('Browse');
  assert.equal(asked, 0);
  await screen.unmount();
});
