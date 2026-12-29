import assert from 'node:assert/strict';
import { test } from 'node:test';
import { toNative } from '../native-helpers.js';

/** An address of the website itself, followed from where it is asked for to where it is written. */
async function said(files: Record<string, string>, entry = 'App.tsx'): Promise<string[]> {
  const { diagnostics } = await toNative(files, entry);
  return diagnostics.filter((d) => d.code === 'native-fetch' || d.code === 'native-image').map((d) => `${d.severity} ${/"([^"]*)"/.exec(d.message)?.[1]}`);
}

const HOOK = `
import { useEffect, useState } from 'react';
export function useFetch(url: string) {
  const [data, setData] = useState<string[]>([]);
  useEffect(() => { fetch(url).then((r) => r.json()).then(setData); }, [url]);
  return data;
}`;

test('an address of the website that reaches fetch through a hook or a function is told of', async () => {
  const app = (address: string): string => `
import { useFetch } from './use-fetch';
export function App({ id }: { id: string }) { return <p>{useFetch(${address}).join(' ')}</p>; }`;
  assert.deepEqual(await said({ 'App.tsx': app('`/api/users/${id}`'), 'use-fetch.ts': HOOK }), ['warning /api/users/…']);
  assert.deepEqual(await said({ 'App.tsx': app("'https://a.example/users'"), 'use-fetch.ts': HOOK }), []);
  // a client that puts the address of the server before the path
  const client = (base: string): string => `
const BASE = ${base};
async function request(path: string) { return (await fetch(\`\${BASE}\${path}\`)).json(); }
export const api = { get: (path: string) => request(path) };`;
  const uses = `
import { api } from './api';
export function App() { return <button onClick={() => { void api.get('/orders'); }}>Load</button>; }`;
  assert.deepEqual(await said({ 'App.tsx': uses, 'api.ts': client("'/api'") }), ['warning /api…']);
  assert.deepEqual(await said({ 'App.tsx': uses, 'api.ts': client("''") }), ['warning /orders']);
  assert.deepEqual(await said({ 'App.tsx': uses, 'api.ts': client("process.env.NEXT_PUBLIC_API ?? ''") }), []);
});

test('an address handed to a component, and the key a library calls a function with, are followed too', async () => {
  assert.deepEqual(await said({ 'App.tsx': `
function Face({ src, name = 'A' }: { src: string; name?: string }) { return <img src={src} alt={name} width={4} height={4} />; }
export function App() { return <div><Face src="/faces/ada.png" /><Face src="https://a.example/b.png" /></div>; }` }), ['warning /faces/ada.png']);
  assert.deepEqual(await said({ 'App.tsx': `
import useSWR from 'swr';
const load = (url: string) => fetch(url).then((r) => r.json());
export function App() { const { data } = useSWR('/api/me', load); return <p>{data?.name}</p>; }` }), ['warning /api/me']);
});
