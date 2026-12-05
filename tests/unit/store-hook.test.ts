/**
 * A hook returning React's store read as it is (`return useSyncExternalStore(subscribe, get)`): reactive state seeded
 * from the snapshot and a subscription torn down on unmount, never the bare call (nothing would import it).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compile } from '../../src/index.js';
import { assertAllCompile, tempProject } from '../helpers.js';

const STORE = `
import { useSyncExternalStore } from 'react';
let selected: string | null = null;
const listeners = new Set<() => void>();
export function select(id: string | null): void {
  selected = id;
  listeners.forEach((l) => l());
}
export function useSelection(): string | null {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => selected,
  );
}
export const useDir = () => useSyncExternalStore(() => () => {}, () => (location.search.includes('rtl') ? 'rtl' : 'ltr'));
`;

const ENTRY = `
import { useDir, useSelection } from './store';
export default function Show() {
  const id = useSelection();
  const dir = useDir();
  return <p className="sel" data-dir={dir}>{id ?? 'none'}</p>;
}
`;

test('useSyncExternalStore returned by a hook: state plus a subscription torn down on unmount', async () => {
  const proj = tempProject({ 'Entry.tsx': ENTRY, 'store.ts': STORE });
  try {
    const r = await compile(proj.file('Entry.tsx'), { targets: ['vue', 'svelte'] });
    for (const tr of r.targets) {
      const loud = tr.diagnostics.filter((d) => d.severity !== 'info').map((d) => `${d.code}: ${d.message}`);
      assert.deepEqual(loud, [], tr.target);
      assertAllCompile(tr.target, tr.files);
      const store = tr.files.find((f) => /store(\.svelte)?\.ts$/.test(f.path))?.contents.replace(/\s+/g, ' ') ?? '';
      assert.doesNotMatch(store, /useSyncExternalStore/, tr.target);
      // a subscribe that takes no listener is called as written
      assert.match(store, /\(\(\) => \(\) => \{\}\)\(\)/, tr.target);
      if (tr.target === 'vue') {
        assert.match(store, /const value = ref<string \| null>\(selected\);/);
        assert.match(store, /onUnmounted\(\(\) => cleanup\?\.\(\)\)/);
        // the store read keeps the type React's checker gave it
        assert.match(store, /ref<'rtl' \| 'ltr'>\(|ref<"rtl" \| "ltr">\(/);
      } else {
        assert.match(store, /let value = \$state\.raw(<string \| null>)?\(selected\);/);
        assert.match(store, /onMount\(\(\) => \{ value = selected; return \(\(listener: \(\) => void\) => \{/);
        assert.match(store, /\$state\.raw<'rtl' \| 'ltr'>\(/);
      }
    }
  } finally {
    proj.remove();
  }
});
