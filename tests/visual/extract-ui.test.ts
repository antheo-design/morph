import { test } from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { compile, verify } from '../../src/index.js';
import type { EmittedFile, VerifyStep, WebTarget } from '../../src/types.js';
import { PACKAGE_ROOT } from '../helpers.js';

// M6, --extract-ui, in a real browser. React renders the ORIGINAL ProductFilters, unchanged, inside the app it reads:
// Next's own router, pathname and search-params contexts (from the installed next) and its zustand store, holding the
// values each target gets as props (tests/fixtures/extract-ui/harness/ProductFiltersApp.tsx). Each target renders the
// SLICED component, as morph emitted it, inside a small wrapper of its framework that passes those values and wires
// the lifted callbacks as an app would: onRouterPush shows the URL it was given (as the React app's router.push does),
// onLogout clears the user (as the store's logout does). Steps click a filter and the sign-out and sign-in buttons: in
// React the original calls its router and its store, in the targets the lifted callbacks are called; both sides must
// look the same and hold the same DOM state after every step.
//
// zustand is not installed in this repository and nothing is installed for a test, so the app is written to a folder
// of the build with a minimal zustand (create, a hook with a selector over useSyncExternalStore, setState) in its own
// node_modules: the store module is the fixture's, recognised by its `create` from 'zustand' as a real one would be.

const TARGETS: WebTarget[] = ['vue', 'svelte', 'angular'];
const FIXTURES = join(PACKAGE_ROOT, 'tests', 'fixtures', 'extract-ui');

const ZUSTAND_JS = `import { useSyncExternalStore } from 'react';
export function create(init) {
  const make = (fn) => {
    let state;
    const listeners = new Set();
    const getState = () => state;
    const setState = (partial) => {
      const next = typeof partial === 'function' ? partial(state) : partial;
      state = { ...state, ...next };
      for (const l of listeners) l();
    };
    const subscribe = (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    };
    state = fn(setState, getState);
    const useStore = (selector = (s) => s) => useSyncExternalStore(subscribe, () => selector(state));
    return Object.assign(useStore, { getState, setState, subscribe });
  };
  return init ? make(init) : make;
}
`;
const ZUSTAND_DTS = `export type SetState<T> = (partial: Partial<T> | ((state: T) => Partial<T>)) => void;
export interface StoreHook<T> {
  (): T;
  <U>(selector: (state: T) => U): U;
  getState(): T;
  setState: SetState<T>;
  subscribe(listener: () => void): () => void;
}
export declare function create<T>(): (init: (set: SetState<T>, get: () => T) => T) => StoreHook<T>;
export declare function create<T>(init: (set: SetState<T>, get: () => T) => T): StoreHook<T>;
`;

const STEPS: VerifyStep[] = [
  { name: 'click the Shoes filter', action: 'click', target: { role: 'button', name: 'Shoes' } },
  // found by its text: the URL router.push (React) and onRouterPush (targets) were given is on the page
  { name: 'the pushed URL is shown', action: 'hover', target: { text: '/products?category=shoes' } },
  { name: 'click the All filter', action: 'click', target: { role: 'button', name: 'All' } },
  { name: 'click Sign out', action: 'click', target: { role: 'button', name: 'Sign out Ada' } },
  { name: 'click Sign in', action: 'click', target: { role: 'button', name: 'Sign in' } },
  { name: 'the login URL is shown', action: 'hover', target: { text: '/login' } },
];

test('extract-ui: the sliced ProductFilters behaves in Vue 3, Svelte 5 and Angular as the original does inside its Next.js app and zustand store', { timeout: 600_000 }, async () => {
  const app = join(PACKAGE_ROOT, `.test-build-extract-ui-${process.pid}`);
  rmSync(app, { recursive: true, force: true });
  try {
    mkdirSync(join(app, 'node_modules', 'zustand'), { recursive: true });
    writeFileSync(join(app, 'tsconfig.json'), '{ "compilerOptions": { "jsx": "react-jsx", "strict": true, "target": "ES2022", "module": "ESNext", "moduleResolution": "Bundler" } }\n');
    writeFileSync(join(app, 'node_modules', 'zustand', 'package.json'), '{ "name": "zustand", "version": "0.0.0-test", "type": "module", "main": "index.js", "types": "index.d.ts" }\n');
    writeFileSync(join(app, 'node_modules', 'zustand', 'index.js'), ZUSTAND_JS);
    writeFileSync(join(app, 'node_modules', 'zustand', 'index.d.ts'), ZUSTAND_DTS);
    for (const f of ['ProductFilters.tsx', 'auth-store.ts']) copyFileSync(join(FIXTURES, f), join(app, f));
    const harness = ['ProductFiltersApp.tsx', 'next-env.ts', 'ProductFiltersApp.vue', 'ProductFiltersApp.svelte', 'product-filters-app.ts'];
    for (const f of harness) copyFileSync(join(FIXTURES, 'harness', f), join(app, f));

    // the slice, as a user gets it: every target passes its compiler and the strict type check
    const sliced = await compile(join(app, 'ProductFilters.tsx'), { targets: TARGETS, extractUi: true });
    for (const tr of sliced.targets) {
      assert.deepEqual(tr.diagnostics.map((d) => `${d.severity} ${d.code}`), ['warning ui-extracted'], `${tr.target}: ${JSON.stringify(tr.diagnostics)}`);
      assert.ok(tr.validated, tr.target);
    }
    // with zustand's types installed, the store values are typed by the checker through them (no fallback note)
    const warning = sliced.targets[0]?.diagnostics[0]?.message ?? '';
    assert.ok(warning.includes('user: null | { id: string; name: string } (user of the store hook useAuthStore (./auth-store), line 17)'), warning);
    assert.ok(!warning.includes('did not resolve'), warning);

    const wrapper: Record<WebTarget, EmittedFile> = {
      vue: { path: 'ProductFiltersApp.vue', contents: readFileSync(join(app, 'ProductFiltersApp.vue'), 'utf8'), kind: 'component' },
      svelte: { path: 'ProductFiltersApp.svelte', contents: readFileSync(join(app, 'ProductFiltersApp.svelte'), 'utf8'), kind: 'component' },
      angular: { path: 'product-filters-app.ts', contents: readFileSync(join(app, 'product-filters-app.ts'), 'utf8'), kind: 'component' },
    };
    const files: Partial<Record<WebTarget, EmittedFile[]>> = {};
    for (const tr of sliced.targets) {
      if (tr.target === 'react-native') continue;
      files[tr.target] = [...tr.files, wrapper[tr.target]];
    }
    const r = await verify(join(app, 'ProductFiltersApp.tsx'), { exportName: 'ProductFiltersApp', targets: TARGETS, compiled: sliced, files, steps: STEPS, unmount: true, width: 480, height: 360 });

    for (const s of r.steps ?? []) console.log(`  ${s.target} ${s.index} ${s.step}: ${(s.match * 100).toFixed(2)}%${s.failure ? ` failure: ${s.failure}` : ''}${s.state.length ? ` state: ${JSON.stringify(s.state)}` : ''}`);
    assert.deepEqual(r.pageErrors, []);
    assert.equal(r.diagnostics.filter((d) => d.severity === 'error').length, 0, JSON.stringify(r.diagnostics));
    const steps = r.steps ?? [];
    assert.equal(steps.length, STEPS.length * TARGETS.length, 'every step compared in every target');
    for (const s of steps) {
      assert.equal(s.failure, undefined, `${s.target} ${s.step}: ${s.failure}`);
      assert.ok(s.match >= 0.99, `${s.target} ${s.step}: ${(s.match * 100).toFixed(2)}% < 99%`);
      // the read-only field holds the URL the callback was given: the same as the one React's router.push was given
      assert.deepEqual(s.state, [], `${s.target} ${s.step}: ${JSON.stringify(s.state)}`);
    }
    // the clicks changed React's page (the original really called its router and store)
    for (const name of ['click the Shoes filter', 'click Sign out', 'click Sign in']) assert.ok(steps.find((s) => s.step === name)?.changedInReact, name);
    assert.ok(r.minMatch >= 0.99, `minMatch ${r.minMatch}`);
    const leaks = r.leaks ?? [];
    assert.equal(leaks.length, TARGETS.length + 1);
    for (const l of leaks.filter((x) => x.framework !== 'react')) assert.ok(l.clean, `${l.framework} leaks: ${JSON.stringify(l.beyondReact)}`);
    console.log(`  ${basename(r.file)}: ${STEPS.length} steps x ${TARGETS.length} targets; lowest ${(r.minMatch * 100).toFixed(2)}%; ${steps.map((s) => `${s.target}/${s.index}:${(s.match * 100).toFixed(2)}`).join(' ')}`);
  } finally {
    rmSync(app, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});

test('extract-ui negative: a target whose lifted callback gets a different URL from the one React pushed is caught', { timeout: 600_000 }, async () => {
  const app = join(PACKAGE_ROOT, `.test-build-extract-ui-neg-${process.pid}`);
  rmSync(app, { recursive: true, force: true });
  try {
    mkdirSync(join(app, 'node_modules', 'zustand'), { recursive: true });
    writeFileSync(join(app, 'tsconfig.json'), '{ "compilerOptions": { "jsx": "react-jsx", "strict": true, "target": "ES2022", "module": "ESNext", "moduleResolution": "Bundler" } }\n');
    writeFileSync(join(app, 'node_modules', 'zustand', 'package.json'), '{ "name": "zustand", "version": "0.0.0-test", "type": "module", "main": "index.js", "types": "index.d.ts" }\n');
    writeFileSync(join(app, 'node_modules', 'zustand', 'index.js'), ZUSTAND_JS);
    writeFileSync(join(app, 'node_modules', 'zustand', 'index.d.ts'), ZUSTAND_DTS);
    for (const f of ['ProductFilters.tsx', 'auth-store.ts']) copyFileSync(join(FIXTURES, f), join(app, f));
    for (const f of ['ProductFiltersApp.tsx', 'next-env.ts']) copyFileSync(join(FIXTURES, 'harness', f), join(app, f));
    const sliced = await compile(join(app, 'ProductFilters.tsx'), { targets: ['vue'], extractUi: true });
    // sabotage: the wrapper records the URL with a trailing slash, as a callback wired to the wrong argument would
    const good = readFileSync(join(FIXTURES, 'harness', 'ProductFiltersApp.vue'), 'utf8');
    const bad = good.replace('lastPush.value = href;', "lastPush.value = `${href}/`;");
    assert.notEqual(bad, good);
    const files = { vue: [...(sliced.targets[0]?.files ?? []), { path: 'ProductFiltersApp.vue', contents: bad, kind: 'component' as const }] };
    const r = await verify(join(app, 'ProductFiltersApp.tsx'), { exportName: 'ProductFiltersApp', targets: ['vue'], compiled: sliced, files, steps: STEPS.slice(0, 2), width: 480, height: 360 });
    const steps = r.steps ?? [];
    const click = steps.find((s) => s.step === 'click the Shoes filter');
    assert.ok(click?.state.some((m) => m.fact.includes('Last navigation') && m.react === '/products?category=shoes' && m.actual === '/products?category=shoes/'), JSON.stringify(click?.state));
    // the URL React's router.push was given is not on the target's page
    assert.ok(steps.find((s) => s.step === 'the pushed URL is shown')?.failure, JSON.stringify(steps));
  } finally {
    rmSync(app, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});
