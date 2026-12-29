import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadNativeHelper, toNative } from '../native-helpers.js';

/** A file that code saves with a link it makes and presses. */

const EXPORTS = `import { useState } from 'react';
export function Export({ rows }: { rows: string[] }) {
  const [saved, setSaved] = useState(false);
  const save = () => {
    const blob = new Blob([rows.join('\\n')], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'rows.csv';
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    setSaved(true);
  };
  return <button onClick={save}>{saved ? 'Saved' : 'Export'}</button>;
}`;

test('a link that code makes to save a file becomes one that opens the share sheet', async () => {
  const { text, diagnostics } = await toNative({ 'src.tsx': EXPORTS });
  const code = text('src.tsx');
  assert.match(code, /const a = new DownloadLink\(\);/);
  assert.match(code, /addressOf\(blob\)/);
  assert.match(code, /forgetAddress\(url\)/);
  assert.doesNotMatch(code, /document|createObjectURL/);
  assert.deepEqual(diagnostics.filter((d) => d.severity !== 'info'), []);
});

test('the direction of the page is that of the phone', async () => {
  const { text, diagnostics } = await toNative({ 'src.tsx': "export function Next({ go }: { go: (by: number) => void }) { return <button onClick={() => go(document.dir === 'rtl' ? -1 : 1)}>Next</button>; }" });
  assert.match(text('src.tsx'), /I18nManager\.isRTL/);
  assert.deepEqual(diagnostics.filter((d) => d.severity !== 'info'), []);
});

interface Download {
  addressOf(blob: unknown): string;
  forgetAddress(address: string): void;
  DownloadLink: new () => { href: string; download: string; click(): void };
}

async function phone() {
  const files = new Map<string, string>();
  const shared: { uri: string; mimeType?: string }[] = [];
  const opened: string[] = [];
  class File {
    readonly uri: string;
    constructor(folder: string, name: string) {
      this.uri = `${folder}/${name}`;
    }
    get exists(): boolean {
      return files.has(this.uri);
    }
    writeSync(content: string, { encoding }: { encoding: 'utf8' | 'base64' }): void {
      files.set(this.uri, Buffer.from(content, encoding).toString('utf8'));
    }
  }
  const helper = await loadNativeHelper<Download>('browser-download.ts', {
    'react-native': { Linking: { openURL: async (address: string) => void opened.push(address) } },
    'expo-file-system': { File, Paths: { cache: 'file:///cache' } },
    'expo-sharing': { isAvailableAsync: async () => true, shareAsync: async (uri: string, { mimeType }: { mimeType?: string }) => void shared.push({ uri, mimeType }) },
  });
  return { ...helper, files, shared, opened };
}

const settled = (): Promise<void> => new Promise((done) => setTimeout(done, 20));

test('the file is written whole and handed on, also when its address is given back at once', async () => {
  const { DownloadLink, addressOf, forgetAddress, files, shared, opened } = await phone();
  const global = globalThis as { FileReader?: unknown };
  const before = global.FileReader;
  global.FileReader = class {
    result = '';
    onload: (() => void) | null = null;
    readAsDataURL(blob: Blob): void {
      void blob.arrayBuffer().then((bytes) => {
        this.result = `data:${blob.type};base64,${Buffer.from(bytes).toString('base64')}`;
        this.onload?.();
      });
    }
  };
  try {
    const link = new DownloadLink();
    link.href = addressOf(new Blob(['name,price\nTée,4'], { type: 'text/csv;charset=utf-8' }));
    link.download = 'a/b.csv';
    link.click();
    forgetAddress(link.href);
    await settled();
    assert.equal(files.get('file:///cache/a-b.csv'), 'name,price\nTée,4');
    assert.deepEqual(shared, [{ uri: 'file:///cache/a-b.csv', mimeType: 'text/csv' }]);

    link.href = 'data:text/plain;charset=utf-8,one%20two';
    link.download = 'note.txt';
    link.click();
    await settled();
    assert.equal(files.get('file:///cache/note.txt'), 'one two');

    link.href = 'https://example.com/';
    link.download = '';
    link.click();
    await settled();
    assert.deepEqual(opened, ['https://example.com/']);
  } finally {
    global.FileReader = before;
  }
});

test('random values come from the phone, not from Math.random', async () => {
  const { text, diagnostics } = await toNative({ 'src.tsx': "export function Key({ show }: { show: (key: string) => void }) { return <button onClick={() => show(Array.from(crypto.getRandomValues(new Uint8Array(4)), (n) => n.toString(16)).join(''))}>New key</button>; }" });
  assert.match(text('src.tsx'), /import \{ getRandomValues(?: as \w+)? \} from 'expo-crypto';/);
  assert.deepEqual(diagnostics.filter((d) => d.severity !== 'info'), []);
});
